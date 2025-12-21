const express = require("express");
const path = require("path");
const fs = require("fs").promises;
const fs_library = require("fs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const CryptoJS = require("crypto-js");

const app = express();
const port = 3000;

app.use(express.json()); // Parse JSON in request body
app.use(express.urlencoded({ extended: true })); // Parses URL-encoded payload

// Serve static files from the public directory (includes your HTML file)
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/view/pairs", async (req, res) => {
  const version = req.query.version;
  console.log({ version });

  const fs = require("fs");
  const path = require("path");

  var key = "";
  var pairs = "";
  var identical = [];
  var refined = [];

  // Asynchronous file reading
  const folderPath = path.join(__dirname, "public", "dis");
  const pairPath = path.join(folderPath, `${version}.json`);
  const keyPath = path.join(folderPath, `${version}.key.json`);
  console.log({ keyPath, pairPath });

  try {
    const data = fs.readFileSync(keyPath, "utf8"); // Synchronously read the file
    //console.log("File content:", data);
    key = JSON.parse(data).key;

    //get player list
    try {
      const data = fs.readFileSync(pairPath, "utf8"); // Synchronously read the file
      //console.log("File content:", data);
      pairs = JSON.parse(data);

      pairs.encryptedList.map((item) => {
        //console.log(decryptMessage(item.participant, key), item.santa);
        identical.push(
          item.santa.name,
          decryptMessage(item.participant, key).name
        );
        refined.push({
          santa: item.santa.name,
          participant: decryptMessage(item.participant, key).name,
        });
      });

      res.json({
        pairsCount: refined.length,
        identicalLines: Object.keys(findIdenticalCount(identical)).length,
        identical: findIdenticalCount(identical),
        //pairs: refined,
      });
      //res.json(pairs);
      //var recipient = decryptMessage();
    } catch (err) {
      console.error("Error reading file:", err);
      res.send(404);
    }
    //res.json({ key });
  } catch (err) {
    console.error("Error reading file:", err);
    res.send(404);
  }
});

app.get("/latestDis", (req, res) => {
  // Specify the path to your server-side folder
  const folderPath = path.join(__dirname, "public" + "/dis");

  fs_library.readdir(folderPath, (err, files) => {
    if (err) {
      return res.status(500).send("Error reading folder");
    }

    // Filter out directories
    const fileStats = files
      .map((file) => ({
        name: file,
        time: fs_library.statSync(path.join(folderPath, file)).ctime.getTime(),
      }))
      .filter(
        (file) =>
          !fs_library.statSync(path.join(folderPath, file.name)).isDirectory()
      )
      .sort((a, b) => b.time - a.time);

    if (fileStats.length > 0) {
      const latestFile = fileStats[0].name;
      res.json({
        dis: latestFile,
        version: latestFile.slice(0, -5),
      });
    } else {
      res.send(404);
    }
  });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.post("/api/saveJson", async (req, res) => {
  try {
    const jsonData = req.body;
    var dis = getFormattedDateString();

    const folderPath = path.join(__dirname, "public" + "/dis");
    const filePath = path.join(folderPath, dis + ".json");
    const keyFilePath = path.join(folderPath, dis + ".key.json");

    // Check if the directory exists, create it if not
    await fs.mkdir(folderPath, { recursive: true });

    var newkeyData = {
      key: jsonData.key,
    };
    var newJsonData = jsonData;
    delete newJsonData.key;

    console.log({
      newJsonData,
      newkeyData,
    });

    // Save JSON data to a file
    await fs.writeFile(keyFilePath, JSON.stringify(newkeyData, null, 2));
    await fs.writeFile(filePath, JSON.stringify(newJsonData, null, 2));

    res.status(200).json({
      message: "JSON data saved successfully.",
      distribution: dis,
    });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

app.post("/reveal-participant", (req, res) => {
  const fs = require("fs");
  const path = require("path");
  // Send 200 OK response immediately
  res.sendStatus(200);

  var key = "";

  const { version, pair } = req.body; // Extract values from body
  var participant = JSON.parse(pair).participant;
  var santa = JSON.parse(pair).santa;
  console.log("Received version:", version, "pair:", pair);
  console.log({ santa, participant });

  // Asynchronous file reading
  const folderPath = path.join(__dirname, "public", "dis");
  const filePath = path.join(folderPath, `${version}.key.json`);
  console.log({ folderPath, filePath });

  try {
    const data = fs.readFileSync(filePath, "utf8"); // Synchronously read the file
    //console.log("File content:", data);
    key = JSON.parse(data).key;

    //console.log({ participant, key });
    //console.log(decryptMessage(participant, key));
    var recipient = decryptMessage(participant, key);

    sendMail(
      santa.name,
      santa.email,
      recipient.name,
      recipient.gender,
      recipient.department
    );
  } catch (err) {
    console.error("Error reading file:", err);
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

  console.log("Generated JWT:", token);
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

    // Log the decrypted message
    console.log("Decrypted Message:", decryptedMessage);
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
                <h1>🎄 Secret Santa Game 2024 🎁</h1>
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
    subject: "Secret Santa Game 2024 - Your Partner Details", // Subject line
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
