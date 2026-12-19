import express from "express";
import dotenv from "dotenv";
import multer from "multer";
import Anthropic from "@anthropic-ai/sdk";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_BYTES,
  analyzeCivicImage,
  classifyComplaint,
  compareDuplicateCandidates,
} from "../services/geminiService.js";
dotenv.config();

const uploadMemoryImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_IMAGE_MIME_TYPES.includes(String(file.mimetype || "").toLowerCase())) {
      return cb(null, true);
    }
    const err = new Error("Unsupported image type. Allowed: image/jpeg, image/png, image/webp.");
    err.statusCode = 400;
    return cb(err);
  },
});

const router = express.Router();
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Officer pool per department
const OFFICERS = {
  "Roads & Infrastructure Dept": [
    { name: "Ramesh Kumar",  phone: "+91 9111222333" },
    { name: "Suresh Verma",  phone: "+91 9444555666" },
    { name: "Prakash Reddy", phone: "+91 9777888999" },
  ],
  "Water Supply & Sewerage Board": [
    { name: "Anil Sharma",   phone: "+91 9222333444" },
    { name: "Vijay Patel",   phone: "+91 9555666777" },
  ],
  "Sanitation & Waste Management Dept": [
    { name: "Govind Singh",  phone: "+91 9333444555" },
    { name: "Raju Nair",     phone: "+91 9666777888" },
  ],
  "GHMC Electrical Wing": [
    { name: "Suresh Babu",   phone: "+91 9222333445" },
    { name: "Kiran Kumar",   phone: "+91 9555666778" },
  ],
  "Parks & Horticulture Dept": [
    { name: "Mohan Das",     phone: "+91 9111222334" },
    { name: "Lakshmi Rao",   phone: "+91 9444555667" },
  ],
  "Public Health & Pest Control Dept": [
    { name: "Sanjay Gupta",  phone: "+91 9333444556" },
  ],
  "Traffic Police & Transport Dept": [
    { name: "Inspector Rao", phone: "+91 9777888000" },
    { name: "SI Reddy",      phone: "+91 9888999111" },
  ],
  "Town Planning & Enforcement Dept": [
    { name: "Prasad Kumar",  phone: "+91 9666777889" },
    { name: "Arjun Singh",   phone: "+91 9555666779" },
  ],
  "General Public Services Dept": [
    { name: "Venkat Rao",    phone: "+91 9999000111" },
  ],
};

/* ── AI Officer Assignment ── */
router.post("/assign-officer", async (req, res) => {
  try {
    const { title, description, category, area, priority, department } = req.body;

    const officers = OFFICERS[department] || OFFICERS["General Public Services Dept"];
    const officerList = officers.map((o, i) => `${i + 1}. ${o.name} (${o.phone})`).join("\n");

    const message = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 300,
      messages: [
        {
          role: "user",
          content: `You are a civic complaint management AI for Hyderabad, India.

A citizen has filed the following complaint:
- Title: ${title}
- Category: ${category}
- Area: ${area}
- Priority: ${priority}
- Department: ${department}
- Description: ${description}

Available officers for this department:
${officerList}

Based on the complaint priority and area, select the best officer.

Respond ONLY in this exact JSON format, no extra text:
{
  "officerName": "exact name from the list above",
  "officerPhone": "exact phone from the list above",
  "reason": "one short sentence why this officer",
  "estimatedHours": 24
}`,
        },
      ],
    });

    const text = message.content[0].text;

    // Parse JSON from response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON in AI response");

    const result = JSON.parse(jsonMatch[0]);

    // Validate officer is from our list — prevent hallucination
    const validOfficer = officers.find(o => o.name === result.officerName);
    if (!validOfficer) {
      result.officerName  = officers[0].name;
      result.officerPhone = officers[0].phone;
      result.reason       = "Assigned based on department availability";
    }

    console.log(`🤖 AI assigned: ${result.officerName} for complaint in ${area}`);

    res.json({
      success:        true,
      officer:        result.officerName,
      officerPhone:   result.officerPhone,
      reason:         result.reason,
      estimatedHours: result.estimatedHours,
    });

  } catch (err) {
    console.error("AI assignment error:", err.message);

    // Fallback — assign first available officer if AI fails
    const officers = OFFICERS[req.body.department] || OFFICERS["General Public Services Dept"];
    res.json({
      success:        true,
      officer:        officers[0].name,
      officerPhone:   officers[0].phone,
      reason:         "Assigned based on department",
      estimatedHours: 48,
    });
  }
});

/* ── Gemini Complaint Classification ── */
router.post("/classify", async (req, res) => {
  try {
    const { title, description, area, landmark, categoryHint, photos } = req.body || {};
    if (!description && !title) {
      return res.status(400).json({ error: "Complaint description or title is required." });
    }
    const analysis = await classifyComplaint({
      title,
      description,
      area,
      landmark,
      categoryHint,
      photos,
    });
    res.json(analysis);
  } catch (err) {
    console.error("AI classify error:", err.message);
    res.status(500).json({ error: "Failed to classify complaint", detail: err.message });
  }
});

/* ── Gemini Duplicate Candidate Comparison ── */
router.post("/compare-duplicates", async (req, res) => {
  try {
    const { newComplaint, existingComplaints } = req.body || {};
    if (!newComplaint || (!newComplaint.description && !newComplaint.title)) {
      return res.status(400).json({ error: "newComplaint with description or title is required." });
    }
    const result = await compareDuplicateCandidates(newComplaint, existingComplaints || []);
    res.json(result);
  } catch (err) {
    console.error("AI duplicate compare error:", err.message);
    res.status(500).json({ error: "Failed to compare duplicate candidates", detail: err.message });
  }
});

/* ── Gemini Vision Image Analysis (In-Memory, No Permanent Storage) ── */
router.post("/analyze-image", (req, res) => {
  uploadMemoryImage.single("image")(req, res, async (uploadErr) => {
    if (uploadErr) {
      const status = uploadErr.code === "LIMIT_FILE_SIZE" ? 400 : uploadErr.statusCode || 400;
      const msg =
        uploadErr.code === "LIMIT_FILE_SIZE"
          ? "Image exceeds maximum allowed size of 5 MB."
          : uploadErr.message;
      return res.status(status).json({ error: msg });
    }

    try {
      let buffer = req.file?.buffer;
      let mimeType = req.file?.mimetype;

      // Optional JSON base64 fallback for programmatic callers
      if (!buffer && req.body?.imageBase64) {
        const match = String(req.body.imageBase64).match(
          /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/
        );
        if (match) {
          mimeType = match[1];
          buffer = Buffer.from(match[2], "base64");
        } else {
          mimeType = req.body.mimeType || "image/jpeg";
          buffer = Buffer.from(String(req.body.imageBase64), "base64");
        }
      }

      if (!buffer) {
        return res.status(400).json({ error: 'Image file is required (form field "image").' });
      }

      const result = await analyzeCivicImage({ buffer, mimeType });
      return res.json(result);
    } catch (err) {
      console.error("AI analyze-image error:", err.message);
      return res
        .status(err.statusCode || 500)
        .json({ error: err.message || "Failed to analyze image" });
    }
  });
});

export default router;
