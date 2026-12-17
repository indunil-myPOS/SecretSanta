const express = require("express");
const path = require("path");
const fs = require("fs").promises;
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const CryptoJS = require("crypto-js");

const app = express();
const port = Number(process.env.PORT) || 3000;
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS, 10);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}
const distributionsFolder = path.join(__dirname, "public", "dis");
const privateKeysFolder = path.join(__dirname, "data", "distribution-keys");
const hrSessionSecret = crypto.randomBytes(32);
const hrLoginAttempts = new Map();
let giftWorkflowQueue = Promise.resolve();

app.use(express.json()); // Parse JSON in request body
app.use(express.urlencoded({ extended: true })); // Parses URL-encoded payload

app.use("/dis", (req, res, next) => {
  let requestedPath;
  try {
    requestedPath = decodeURIComponent(req.path);
  } catch {
    return res.sendStatus(400);
  }
  if (!/^\/\d{15}\.json$/.test(requestedPath)) {
    return res.sendStatus(404);
  }
  next();
});

// Serve static files from the public directory (includes your HTML file)
app.use(express.static(path.join(__dirname, "public")));

function isValidDistributionVersion(version) {
  return typeof version === "string" && /^\d{15}$/.test(version);
}

async function readDistributionKey(version) {
  if (!isValidDistributionVersion(version)) {
    throw new Error("Invalid distribution version");
  }

  const privateKeyPath = path.join(privateKeysFolder, `${version}.key.json`);
  const keyData = JSON.parse(await fs.readFile(privateKeyPath, "utf8"));
  if (!keyData || typeof keyData.key !== "string" || keyData.key.length === 0) {
    throw new Error("Distribution key is invalid");
  }
  return keyData.key;
}

function requireHrSession(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer ([^\s]+)$/);
  if (!match) {
    return res.status(401).json({ error: "HR sign-in required" });
  }

  try {
    const session = jwt.verify(match[1], hrSessionSecret, {
      audience: "secret-santa-handover",
      issuer: "secret-santa",
    });
    if (session.role !== "hr") {
      return res.status(401).json({ error: "HR sign-in required" });
    }
    next();
  } catch {
    res.status(401).json({ error: "HR session expired; sign in again" });
  }
}

function requireSecureTransport(req, res, next) {
  if (process.env.NODE_ENV === "production" && !req.secure) {
    return res.status(403).json({ error: "HTTPS is required for HR access" });
  }
  next();
}

function serializeGiftWorkflow(work) {
  const result = giftWorkflowQueue.then(work);
  giftWorkflowQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function findGiftAssignment(code) {
  const files = (await fs.readdir(distributionsFolder))
    .filter((file) => /^\d{15}\.json$/.test(file))
    .sort((a, b) => b.localeCompare(a));

  for (const file of files) {
    const version = file.slice(0, -5);
    const filePath = path.join(distributionsFolder, file);
    const distribution = JSON.parse(await fs.readFile(filePath, "utf8"));
    if (!Array.isArray(distribution.encryptedList)) {
      continue;
    }

    const matches = distribution.encryptedList.filter(
      (pair) => pair.participant === code
    );
    if (matches.length === 0) {
      continue;
    }
    if (matches.length !== 1 || !Array.isArray(distribution.initialList)) {
      throw new Error("Distribution assignment is ambiguous or invalid");
    }

    const key = await readDistributionKey(version);
    const participant = decryptMessage(matches[0].participant, key);
    if (!participant || participant.id === undefined || participant.id === null) {
      throw new Error("QR assignment could not be validated");
    }

    const participantEntry = distribution.initialList.find(
      (entry) => String(entry.id) === String(participant.id)
    );
    if (!participantEntry) {
      throw new Error("QR assignment does not match the participant list");
    }

    return { version, filePath, distribution, participant, participantEntry };
  }
  return null;
}

function getDeliveryParticipant(participant) {
  return {
    id: participant.id,
    name: typeof participant.name === "string" ? participant.name : "",
    company: typeof participant.company === "string" ? participant.company : "",
    department:
      typeof participant.department === "string" ? participant.department : "",
  };
}

app.post("/api/hr/login", requireSecureTransport, (req, res) => {
  const accessCode =
    req.body && typeof req.body.accessCode === "string" ? req.body.accessCode : "";
  const configuredCode = process.env.HR_ACCESS_CODE;
  if (!configuredCode || configuredCode.length < 16) {
    return res.status(503).json({ error: "HR access is not configured securely" });
  }

  const now = Date.now();
  const ip = req.ip;
  for (const [attemptIp, attempt] of hrLoginAttempts) {
    if (attempt.resetAt <= now) {
      hrLoginAttempts.delete(attemptIp);
    }
  }
  let attempts = hrLoginAttempts.get(ip);
  if (!attempts || attempts.resetAt <= now) {
    attempts = { count: 0, resetAt: now + 15 * 60 * 1000 };
    hrLoginAttempts.set(ip, attempts);
  }
  if (attempts.count >= 5) {
    return res.status(429).json({ error: "Too many sign-in attempts; try again later" });
  }

  const expectedHash = crypto.createHash("sha256").update(configuredCode).digest();
  const actualHash = crypto.createHash("sha256").update(accessCode.slice(0, 256)).digest();
  if (accessCode.length > 256 || !crypto.timingSafeEqual(expectedHash, actualHash)) {
    attempts.count += 1;
    return res.status(401).json({ error: "Invalid HR access code" });
  }

  hrLoginAttempts.delete(ip);
  const token = jwt.sign({ role: "hr" }, hrSessionSecret, {
    audience: "secret-santa-handover",
    expiresIn: "15m",
    issuer: "secret-santa",
  });
  res.json({ token, expiresIn: 900 });
});

app.get("/api/view/pairs", async (req, res) => {
  const version = req.query.version;
  if (!isValidDistributionVersion(version)) {
    return res.status(400).json({ error: "Invalid distribution version" });
  }

  try {
    const [key, distributionText] = await Promise.all([
      readDistributionKey(version),
      fs.readFile(path.join(distributionsFolder, `${version}.json`), "utf8"),
    ]);
    const distribution = JSON.parse(distributionText);
    const identical = [];

    for (const item of distribution.encryptedList) {
      const participant = decryptMessage(item.participant, key);
      if (!participant) {
        return res.status(500).json({ error: "Distribution data is invalid" });
      }
      identical.push(item.santa.name, participant.name);
    }

    const counts = findIdenticalCount(identical);
    res.json({
      pairsCount: distribution.encryptedList.length,
      identicalLines: Object.keys(counts).length,
      identical: counts,
    });
  } catch (error) {
    console.error("Unable to read distribution:", error.message);
    res.status(404).json({ error: "Distribution not found" });
  }
});

app.get("/latestDis", async (req, res) => {
  try {
    const files = await fs.readdir(distributionsFolder);
    const distributions = files
      .filter((file) => /^\d{15}\.json$/.test(file))
      .sort((a, b) => b.localeCompare(a));
    if (distributions.length === 0) {
      return res.sendStatus(404);
    }

    const latestFile = distributions[0];
    res.json({
      dis: latestFile,
      version: latestFile.slice(0, -5),
    });
  } catch (error) {
    console.error("Unable to read distributions:", error.message);
    res.status(500).json({ error: "Unable to read distributions" });
  }
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.post("/api/saveJson", requireSecureTransport, requireHrSession, async (req, res) => {
  try {
    const jsonData = req.body;
    if (
      !jsonData ||
      typeof jsonData.key !== "string" ||
      !Array.isArray(jsonData.initialList) ||
      !Array.isArray(jsonData.encryptedList)
    ) {
      return res.status(400).json({ error: "Invalid distribution data" });
    }

    const dis = getFormattedDateString();
    const filePath = path.join(distributionsFolder, `${dis}.json`);
    const keyFilePath = path.join(privateKeysFolder, `${dis}.key.json`);

    await Promise.all([
      fs.mkdir(distributionsFolder, { recursive: true }),
      fs.mkdir(privateKeysFolder, { recursive: true }),
    ]);
    await fs.writeFile(keyFilePath, JSON.stringify({ key: jsonData.key }, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    const { key, ...distribution } = jsonData;
    await fs.writeFile(filePath, JSON.stringify(distribution, null, 2), {
      flag: "wx",
    });

    res.status(200).json({
      message: "JSON data saved successfully.",
      distribution: dis,
    });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

app.post("/api/handover", requireSecureTransport, requireHrSession, async (req, res) => {
  const code =
    req.body && typeof req.body.code === "string" ? req.body.code.trim() : "";
  if (!code || code.length > 4096) {
    return res.status(400).json({ error: "Invalid QR code" });
  }

  const work = serializeGiftWorkflow(async () => {
    const assignment = await findGiftAssignment(code);
    if (!assignment) {
      return { status: 404, body: { error: "QR code is not recognized" } };
    }

    const { participantEntry, participant, distribution, filePath, version } = assignment;
    const alreadyGifted = participantEntry.gifted === true;
    if (!alreadyGifted) {
      participantEntry.gifted = true;
      participantEntry.giftedAt = new Date().toISOString();
      await fs.writeFile(filePath, JSON.stringify(distribution, null, 2));
    }

    return {
      status: 200,
      body: {
        distribution: version,
        participantId: participant.id,
        alreadyGifted,
      },
    };
  });

  try {
    const result = await work;
    res.status(result.status).json(result.body);
  } catch (error) {
    console.error("Unable to record gift handover:", error.message);
    res.status(500).json({ error: "Unable to record gift handover" });
  }
});

app.post(
  "/api/gift-distribution/preview",
  requireSecureTransport,
  requireHrSession,
  async (req, res) => {
    const code =
      req.body && typeof req.body.code === "string" ? req.body.code.trim() : "";
    if (!code || code.length > 4096) {
      return res.status(400).json({ error: "Invalid QR code" });
    }

    try {
      const result = await serializeGiftWorkflow(async () => {
        const assignment = await findGiftAssignment(code);
        if (!assignment) {
          return { status: 404, body: { error: "QR code is not recognized" } };
        }
        if (assignment.participantEntry.gifted !== true) {
          return {
            status: 409,
            body: { error: "This gift has not been handed over to HR yet" },
          };
        }

        return {
          status: 200,
          body: {
            distribution: assignment.version,
            participant: getDeliveryParticipant(assignment.participantEntry),
            alreadyDelivered: assignment.participantEntry.delivered === true,
            deliveredAt: assignment.participantEntry.deliveredAt || null,
          },
        };
      });
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("Unable to look up gift recipient:", error.message);
      res.status(500).json({ error: "Unable to look up gift recipient" });
    }
  }
);

app.post(
  "/api/gift-distribution/confirm",
  requireSecureTransport,
  requireHrSession,
  async (req, res) => {
    const code =
      req.body && typeof req.body.code === "string" ? req.body.code.trim() : "";
    if (!code || code.length > 4096) {
      return res.status(400).json({ error: "Invalid QR code" });
    }

    try {
      const result = await serializeGiftWorkflow(async () => {
        const assignment = await findGiftAssignment(code);
        if (!assignment) {
          return { status: 404, body: { error: "QR code is not recognized" } };
        }
        if (assignment.participantEntry.gifted !== true) {
          return {
            status: 409,
            body: { error: "This gift has not been handed over to HR yet" },
          };
        }

        const alreadyDelivered = assignment.participantEntry.delivered === true;
        if (!alreadyDelivered) {
          assignment.participantEntry.delivered = true;
          assignment.participantEntry.deliveredAt = new Date().toISOString();
          await fs.writeFile(
            assignment.filePath,
            JSON.stringify(assignment.distribution, null, 2)
          );
        }

        return {
          status: 200,
          body: {
            distribution: assignment.version,
            participant: getDeliveryParticipant(assignment.participantEntry),
            alreadyDelivered,
            deliveredAt: assignment.participantEntry.deliveredAt,
          },
        };
      });
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("Unable to confirm gift delivery:", error.message);
      res.status(500).json({ error: "Unable to confirm gift delivery" });
    }
  }
);

app.post("/reveal-participant", async (req, res) => {
  const { version, pair } = req.body || {};
  if (!isValidDistributionVersion(version) || typeof pair !== "string") {
    return res.status(400).json({ error: "Invalid participant request" });
  }

  try {
    const parsedPair = JSON.parse(pair);
    if (
      typeof parsedPair.participant !== "string" ||
      !parsedPair.santa ||
      parsedPair.santa.id === undefined ||
      parsedPair.santa.id === null
    ) {
      return res.status(400).json({ error: "Invalid participant request" });
    }

    const distribution = JSON.parse(
      await fs.readFile(path.join(distributionsFolder, `${version}.json`), "utf8")
    );
    const matches = distribution.encryptedList.filter(
      (entry) => String(entry.santa.id) === String(parsedPair.santa.id)
    );
    if (matches.length !== 1 || matches[0].participant !== parsedPair.participant) {
      return res.status(400).json({ error: "Participant assignment is not valid" });
    }

    const key = await readDistributionKey(version);
    const recipient = decryptMessage(matches[0].participant, key);
    if (!recipient) {
      return res.status(400).json({ error: "Unable to verify participant" });
    }

    await sendMail(
      matches[0].santa.name,
      matches[0].santa.email,
      recipient.name,
      recipient.gender,
      recipient.department
    );
    res.sendStatus(200);
  } catch (error) {
    console.error("Unable to reveal participant:", error.message);
    res.status(500).json({ error: "Unable to send participant details" });
  }
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Secret Santa app listening on port ${port}`);
});

function getFormattedDateString() {
  const now = new Date();

  const year = now.getFullYear().toString().slice(-2);
  const month = (now.getMonth() + 1).toString().padStart(2, "0");
  const day = now.getDate().toString().padStart(2, "0");
  const hours = now.getHours().toString().padStart(2, "0");
  const minutes = now.getMinutes().toString().padStart(2, "0");
  const seconds = now.getSeconds().toString().padStart(2, "0");
  const milliseconds = now.getMilliseconds().toString().padStart(3, "0");

  return `${year}${month}${day}${hours}${minutes}${seconds}${milliseconds}`;
}

function generateJWT(secretKey, payload) {
  // Payload to include in the JWT
  const data = {
    ...payload,
  };

  // Options for JWT
  const options = {
    //expiresIn: "1h", // Token expiration time
  };

  // Generate the JWT
  const token = jwt.sign(data, secretKey, options);

  return token;
}

function decryptMessage(encryptedMessage, key) {
  try {
    // Decrypt the message using AES in ECB mode (no IV required)
    const decryptedBytes = CryptoJS.AES.decrypt(encryptedMessage, key);

    // Convert decrypted bytes to a UTF-8 string
    const decryptedMessage = decryptedBytes.toString(CryptoJS.enc.Utf8);

    // If decryption fails, the result will be empty. Return error message if failed.
    if (!decryptedMessage) {
      throw new Error(
        "Decryption failed. The message or key may be incorrect."
      );
    }

    return JSON.parse(decryptedMessage);
  } catch (error) {
    console.error("Error during decryption:", error.message);
    return null; // Return null if there's an error
  }
}

async function sendMail(
  participantName,
  participantEmail,
  recipientName,
  recipientGender,
  recipientDepartment
) {
  const eventLink =
    "https://docs.google.com/spreadsheets/d/1L3diOzj6_42PjGkhWNcRFGu1Ms_qJelMR9OJ6RgXbEA/edit?usp=sharing";

  // Email template
  const emailHtml = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Secret Santa Game 2024</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                background-color: #f4f4f9;
                margin: 0;
                padding: 0;
                color: #333;
            }
            .email-container {
                width: 100%;
                max-width: 600px;
                margin: 20px auto;
                background-color: #ffffff;
                padding: 20px;
                border-radius: 8px;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
            }
            .header {
                text-align: center;
                background: linear-gradient(135deg, #d32f2f, #388e3c);
                padding: 30px;
                border-radius: 8px 8px 0 0;
                color: white;
            }
            .header h1 {
                font-size: 36px;
                margin: 0;
            }
            .header p {
                font-size: 16px;
                margin: 5px 0;
            }
            .content {
                margin-top: 20px;
                font-size: 16px;
                line-height: 1.6;
            }
            .content h2 {
                color: #388e3c;
            }
            .content p {
                color: #555;
            }
            .content .btn {
                display: inline-block;
                background-color: #d32f2f;
                color: white;
                padding: 15px 30px;
                text-decoration: none;
                font-weight: bold;
                border-radius: 50px;
                margin-top: 20px;
            }
            .footer {
                margin-top: 40px;
                text-align: center;
                font-size: 14px;
                color: #888;
            }
            .footer a {
                color: #388e3c;
                text-decoration: none;
            }
        </style>
    </head>
    <body>
        <div class="email-container">
            <div class="header">
                <h1>🎄 Secret Santa Game 2026 🎁</h1>
                <p>Let the Christmas magic begin! Here's all you need to know to participate.</p>
            </div>

            <div class="content" style="padding:10px;">
                <h2>Welcome, <strong>${participantName}</strong>!</h2>
                <p>Thank you for joining our Secret Santa Game! We’re excited to spread some holiday cheer together. Here’s the information you need:</p>

                <ul>
                    <li><strong>Recipient:</strong> ${recipientName}</li>
                    <li><strong>Gender:</strong> ${recipientGender}</li>
                    <li><strong>Depatment:</strong> ${recipientDepartment}</li>
                    <li><strong>Gift Guidelines:</strong> Minimum gift value is Rs.2,500</li>
                    <li><strong>Deadline:</strong> Please submit your gift by 19th December 2024</li>
                </ul>

                <p>Your Secret Santa partner is: <strong>${recipientName}</strong></p>
                <p><strong>Important:</strong> Please keep your Secret Santa partner’s identity a secret! 🎅</p>

                <a href="${eventLink}" class="btn">Gift Expectation</a>
            </div>

            <div class="footer">
                <p>If you have any questions, feel free to reach out to us at <a href="mailto:support@example.com">info@mypos.lk</a>.</p>
                <p>We hope you have a wonderful holiday season filled with joy and surprises!</p>
            </div>
        </div>
    </body>
    </html>
    `;

  // Nodemailer transport setup using Gmail with app password
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: "indunil@mypos.lk", // Your email address
      pass: "jdev clfo mggw ttum", // Replace with your generated app password
    },
  });
  // Email options
  const mailOptions = {
    from: "indunil@mypos.lk", // Sender address
    to: participantEmail, // Recipient email address
    subject: "Secret Santa Game 2026 - Your Partner Details", // Subject line
    html: emailHtml, // HTML email body
  };

  // Send email
  transporter.sendMail(mailOptions, (error, info) => {
    if (error) {
      console.log("Error sending email: " + error.toString());
    }
    console.log("Email sent successfully: " + info.response);
  });
}

function findIdenticalCount(array) {
  const countMap = {}; // Object to store counts

  array.forEach((item) => {
    countMap[item] = (countMap[item] || 0) + 1; // Increment count or initialize to 1
  });

  return countMap;
}
