"use strict";

const express = require("express");
const path = require("node:path");

const app = express();
const port = Number(process.env.PORT) || 3000;
const maxImageBytes = 5 * 1024 * 1024;
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const dataUrlPattern = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

app.disable("x-powered-by");
app.use((request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(self), microphone=()");
  response.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "script-src 'self' 'unsafe-eval' https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'"
  ].join("; "));
  next();
});
app.use(express.json({ limit: "7mb", strict: true }));

app.get(["/", "/index.html"], (request, response) => {
  response.sendFile(path.join(__dirname, "index.html"));
});
app.get("/styles.css", (request, response) => {
  response.sendFile(path.join(__dirname, "styles.css"));
});
app.get("/app.js", (request, response) => {
  response.sendFile(path.join(__dirname, "app.js"));
});

app.post("/api/describe", async (request, response) => {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    response.status(503).json({ error: "AI descriptions are not configured on this server." });
    return;
  }
  if (!request.body || typeof request.body.image !== "string") {
    response.status(400).json({ error: "Provide an image to describe." });
    return;
  }

  const match = dataUrlPattern.exec(request.body.image);
  if (!match || !allowedImageTypes.has(match[1])) {
    response.status(400).json({ error: "Image must be a valid JPEG, PNG, or WebP data URL." });
    return;
  }
  const imageBytes = Buffer.from(match[2], "base64");
  if (!imageBytes.length || imageBytes.length > maxImageBytes) {
    response.status(413).json({ error: "Image is empty or exceeds the 5 MB limit." });
    return;
  }

  const model = process.env.OPENROUTER_MODEL || "google/gemini-2.0-flash-001";
  try {
    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "http://localhost:3000",
        "X-Title": "Vision Object Detection"
      },
      body: JSON.stringify({
        model,
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "Briefly describe the visible scene and objects. Do not infer sensitive personal details." },
            { type: "image_url", image_url: { url: request.body.image } }
          ]
        }],
        max_tokens: 180
      }),
      signal: AbortSignal.timeout(30000)
    });
    const payload = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      console.error("OpenRouter request failed with status", upstream.status);
      response.status(502).json({ error: "The AI provider could not process this image. Please try again." });
      return;
    }
    const description = payload && payload.choices && payload.choices[0] &&
      payload.choices[0].message && payload.choices[0].message.content;
    if (typeof description !== "string" || !description.trim()) {
      console.error("OpenRouter returned no text description.");
      response.status(502).json({ error: "The AI provider returned no description. Please try again." });
      return;
    }
    response.json({ description: description.trim() });
  } catch (error) {
    console.error("OpenRouter request could not be completed.", error);
    response.status(502).json({ error: "The AI description service is unavailable. Please try again." });
  }
});

app.use((error, request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    response.status(400).json({ error: "Request body must contain valid JSON." });
    return;
  }
  if (error.type === "entity.too.large") {
    response.status(413).json({ error: "Request is too large. Maximum image size is 5 MB." });
    return;
  }
  console.error("Unhandled server error.", error);
  response.status(500).json({ error: "An unexpected server error occurred." });
});

app.listen(port, () => {
  console.log(`Vision app listening on port ${port}`);
});
