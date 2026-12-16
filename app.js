"use strict";

const camera = document.querySelector("#camera");
const uploadedImage = document.querySelector("#uploaded-image");
const overlay = document.querySelector("#overlay");
const mediaStage = document.querySelector("#media-stage");
const emptyState = document.querySelector("#empty-state");
const cameraButton = document.querySelector("#camera-button");
const stopCameraButton = document.querySelector("#stop-camera-button");
const imageInput = document.querySelector("#image-input");
const modelStatus = document.querySelector("#model-status");
const sourceBadge = document.querySelector("#source-badge");
const confidenceInput = document.querySelector("#confidence-input");
const confidenceValue = document.querySelector("#confidence-value");
const detectionList = document.querySelector("#detection-list");
const detectionsSubtitle = document.querySelector("#detections-subtitle");
const objectTotal = document.querySelector("#object-total");
const detectionCount = document.querySelector("#detection-count");
const soundToggle = document.querySelector("#sound-toggle");
const soundOptions = document.querySelector("#sound-options");
const soundCategory = document.querySelector("#sound-category");
const aiConsent = document.querySelector("#ai-consent");
const describeButton = document.querySelector("#describe-button");
const aiStatus = document.querySelector("#ai-status");
const descriptionResult = document.querySelector("#description-result");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const AI_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const CATEGORY_COLORS = new Map();

let model = null;
let cameraStream = null;
let animationFrame = null;
let activeSource = null;
let lastDetections = [];
let lastAlerted = false;
let uploadedObjectUrl = null;
let aiRequestPending = false;

function setModelStatus(message, state) {
  modelStatus.classList.remove("is-ready", "is-error");
  if (state) modelStatus.classList.add(`is-${state}`);
  modelStatus.innerHTML = `<span class="status-dot${state === "ready" ? "" : state === "error" ? "" : " loading-dot"}"></span> ${message}`;
}

function categoryColor(category) {
  if (!CATEGORY_COLORS.has(category)) {
    const hue = (CATEGORY_COLORS.size * 137.508) % 360;
    CATEGORY_COLORS.set(category, `hsl(${hue.toFixed(1)} 75% 68%)`);
  }
  return CATEGORY_COLORS.get(category);
}

function updateMediaDimensions(width, height) {
  if (!width || !height) return;
  overlay.width = width;
  overlay.height = height;
  mediaStage.style.aspectRatio = `${width} / ${height}`;
  mediaStage.classList.add("has-media");
}

function setSource(source, label) {
  activeSource = source;
  emptyState.hidden = true;
  overlay.hidden = false;
  detectionCount.hidden = false;
  sourceBadge.textContent = label;
  sourceBadge.setAttribute("aria-label", `Source: ${label.toLowerCase()}`);
  describeButton.disabled = !aiConsent.checked || !source;
  descriptionResult.hidden = true;
  descriptionResult.textContent = "";
  aiStatus.textContent = aiConsent.checked
    ? "This image will be sent to OpenRouter only when you request a description."
    : "AI descriptions are optional. No image is sent unless you request one.";
}

function clearSource() {
  activeSource = null;
  camera.hidden = true;
  uploadedImage.hidden = true;
  overlay.hidden = true;
  detectionCount.hidden = true;
  mediaStage.classList.remove("has-media");
  mediaStage.style.aspectRatio = "";
  emptyState.hidden = false;
  sourceBadge.textContent = "NO SOURCE";
  describeButton.disabled = true;
  clearDetectionList();
}

function clearDetectionList() {
  lastDetections = [];
  detectionList.replaceChildren();
  const empty = document.createElement("p");
  empty.className = "list-empty";
  empty.textContent = "Nothing detected yet";
  detectionList.append(empty);
  detectionsSubtitle.textContent = "Objects will appear here as they’re identified.";
  objectTotal.textContent = "0";
  detectionCount.textContent = "";
  const context = overlay.getContext("2d");
  context.clearRect(0, 0, overlay.width, overlay.height);
}

function drawDetections(predictions) {
  const width = overlay.width;
  const height = overlay.height;
  const context = overlay.getContext("2d");
  context.clearRect(0, 0, width, height);
  context.lineWidth = Math.max(2, width / 400);
  context.font = `600 ${Math.max(13, width / 42)}px "DM Sans", sans-serif`;
  context.textBaseline = "top";

  for (const prediction of predictions) {
    const [x, y, boxWidth, boxHeight] = prediction.bbox;
    const color = categoryColor(prediction.class);
    const label = `${prediction.class}  ${Math.round(prediction.score * 100)}%`;
    const textWidth = context.measureText(label).width;
    const fontSize = Math.max(13, width / 42);
    const labelHeight = fontSize + 10;
    const labelY = Math.max(0, y - labelHeight);
    context.strokeStyle = color;
    context.strokeRect(x, y, boxWidth, boxHeight);
    context.fillStyle = color;
    context.fillRect(x, labelY, textWidth + 12, labelHeight);
    context.fillStyle = "#101827";
    context.fillText(label, x + 6, labelY + 5);
  }
}

function updateDetectionList(predictions) {
  lastDetections = predictions;
  objectTotal.textContent = String(predictions.length);
  detectionCount.textContent = `${predictions.length} object${predictions.length === 1 ? "" : "s"}`;
  detectionsSubtitle.textContent = predictions.length
    ? `Showing ${predictions.length} object${predictions.length === 1 ? "" : "s"} above the confidence threshold.`
    : "No objects found above the confidence threshold.";
  detectionList.replaceChildren();
  if (!predictions.length) {
    const empty = document.createElement("p");
    empty.className = "list-empty";
    empty.textContent = "No objects above threshold";
    detectionList.append(empty);
  }
  for (const prediction of predictions) {
    const color = categoryColor(prediction.class);
    const pill = document.createElement("span");
    pill.className = "object-pill";
    pill.style.setProperty("--pill-color", color);
    pill.style.setProperty("--pill-border", `color-mix(in srgb, ${color} 34%, transparent)`);
    pill.style.setProperty("--pill-bg", `color-mix(in srgb, ${color} 9%, transparent)`);
    pill.append(document.createTextNode(prediction.class));
    const score = document.createElement("span");
    score.className = "object-pill-score";
    score.textContent = `${Math.round(prediction.score * 100)}%`;
    pill.append(score);
    detectionList.append(pill);
  }
  updateSound(predictions);
}

function updateSound(predictions) {
  const category = soundCategory.value;
  const matched = soundToggle.checked && predictions.some((prediction) =>
    category === "any" || prediction.class === category
  );
  if (matched && !lastAlerted) playTone();
  lastAlerted = matched;
}

function playTone() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  const context = new AudioContextClass();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = 740;
  gain.gain.setValueAtTime(0.08, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.16);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.16);
  oscillator.addEventListener("ended", () => context.close(), { once: true });
}

function getDetectionSource() {
  if (activeSource === "camera" && camera.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return camera;
  if (activeSource === "image" && uploadedImage.complete && uploadedImage.naturalWidth) return uploadedImage;
  return null;
}

async function detectAndRender() {
  if (!model || !activeSource) return;
  const source = getDetectionSource();
  if (!source) return;
  const threshold = Number(confidenceInput.value) / 100;
  const predictions = await model.detect(source);
  const filtered = predictions.filter((prediction) => prediction.score >= threshold);
  drawDetections(filtered);
  updateDetectionList(filtered);
}

async function detectionLoop() {
  if (activeSource !== "camera" || !cameraStream) return;
  try {
    await detectAndRender();
  } catch (error) {
    console.error("Object detection failed.", error);
    setModelStatus("Detection error. Try restarting the camera.", "error");
    stopCamera();
    return;
  }
  if (activeSource === "camera") animationFrame = requestAnimationFrame(detectionLoop);
}

function stopCamera() {
  if (animationFrame !== null) cancelAnimationFrame(animationFrame);
  animationFrame = null;
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) track.stop();
  }
  cameraStream = null;
  camera.srcObject = null;
  camera.hidden = true;
  stopCameraButton.hidden = true;
  cameraButton.querySelector("span").textContent = "Enable camera";
  if (activeSource === "camera") clearSource();
  lastAlerted = false;
}

async function startCamera() {
  if (!model) return;
  if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
    setModelStatus("Camera access requires HTTPS.", "error");
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setModelStatus("This browser does not support camera access.", "error");
    return;
  }
  stopCamera();
  if (uploadedObjectUrl) {
    URL.revokeObjectURL(uploadedObjectUrl);
    uploadedObjectUrl = null;
  }
  uploadedImage.hidden = true;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "environment" }
    });
    camera.srcObject = cameraStream;
    camera.hidden = false;
    await camera.play();
    const width = camera.videoWidth;
    const height = camera.videoHeight;
    updateMediaDimensions(width, height);
    setSource("camera", "LIVE CAMERA");
    stopCameraButton.hidden = false;
    cameraButton.querySelector("span").textContent = "Camera enabled";
    setModelStatus("Model ready · detecting objects", "ready");
    animationFrame = requestAnimationFrame(detectionLoop);
  } catch (error) {
    console.error("Could not start the camera.", error);
    if (cameraStream) {
      for (const track of cameraStream.getTracks()) track.stop();
    }
    cameraStream = null;
    camera.srcObject = null;
    camera.hidden = true;
    stopCameraButton.hidden = true;
    cameraButton.querySelector("span").textContent = "Enable camera";
    const message = error.name === "NotAllowedError"
      ? "Camera permission was denied. Allow access in your browser settings."
      : error.name === "NotFoundError"
        ? "No camera was found on this device."
        : "Could not start the camera. Check the connection and try again.";
    setModelStatus(message, "error");
  }
}

async function loadUploadedImage(file) {
  if (!file) return;
  if (!IMAGE_TYPES.has(file.type)) {
    setModelStatus("Choose a JPEG, PNG, WebP, or GIF image.", "error");
    imageInput.value = "";
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    setModelStatus("Image is too large. Maximum size is 10 MB.", "error");
    imageInput.value = "";
    return;
  }
  stopCamera();
  if (uploadedObjectUrl) URL.revokeObjectURL(uploadedObjectUrl);
  uploadedObjectUrl = URL.createObjectURL(file);
  uploadedImage.onload = async () => {
    updateMediaDimensions(uploadedImage.naturalWidth, uploadedImage.naturalHeight);
    uploadedImage.hidden = false;
    setSource("image", "UPLOADED IMAGE");
    setModelStatus("Model ready · image analyzed", "ready");
    try {
      await detectAndRender();
    } catch (error) {
      console.error("Image detection failed.", error);
      setModelStatus("Could not analyze this image. Try another one.", "error");
    }
  };
  uploadedImage.onerror = () => {
    setModelStatus("Could not read this image. Try another file.", "error");
    clearSource();
    URL.revokeObjectURL(uploadedObjectUrl);
    uploadedObjectUrl = null;
  };
  uploadedImage.src = uploadedObjectUrl;
  imageInput.value = "";
}

function makeImageDataUrl(source, maxBytes) {
  const width = source.videoWidth || source.naturalWidth;
  const height = source.videoHeight || source.naturalHeight;
  if (!width || !height) throw new Error("The selected image is not ready.");
  const maxDimension = 1280;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare this image.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  let quality = 0.86;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length * 0.75 > maxBytes && quality > 0.4) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrl.length * 0.75 > maxBytes) throw new Error("This image is too large to send for AI analysis.");
  return dataUrl;
}

async function describeScene() {
  if (!aiConsent.checked || !activeSource || aiRequestPending) return;
  const source = getDetectionSource();
  if (!source) {
    aiStatus.textContent = "Wait for the camera or image to be ready, then try again.";
    return;
  }
  aiRequestPending = true;
  describeButton.disabled = true;
  descriptionResult.hidden = true;
  aiStatus.textContent = "Preparing image and requesting a description…";
  try {
    const image = makeImageDataUrl(source, AI_IMAGE_BYTES);
    const response = await fetch("/api/describe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "The description service is unavailable.");
    if (typeof payload.description !== "string" || !payload.description.trim()) {
      throw new Error("The AI service returned an empty description.");
    }
    descriptionResult.textContent = payload.description.trim();
    descriptionResult.hidden = false;
    aiStatus.textContent = "Description complete. The image was sent to OpenRouter for processing.";
  } catch (error) {
    console.error("Could not describe the scene.", error);
    aiStatus.textContent = error.message || "Could not get a description. Please try again.";
  } finally {
    aiRequestPending = false;
    describeButton.disabled = !aiConsent.checked || !activeSource;
  }
}

confidenceInput.addEventListener("input", () => {
  confidenceValue.value = `${confidenceInput.value}%`;
  confidenceValue.textContent = `${confidenceInput.value}%`;
  if (activeSource === "image") {
    detectAndRender().catch((error) => {
      console.error("Could not update image detections.", error);
      setModelStatus("Could not update detections.", "error");
    });
  }
});

cameraButton.addEventListener("click", startCamera);
stopCameraButton.addEventListener("click", stopCamera);
imageInput.addEventListener("change", () => loadUploadedImage(imageInput.files && imageInput.files[0]));
soundToggle.addEventListener("change", () => {
  soundOptions.hidden = !soundToggle.checked;
  lastAlerted = false;
});
soundCategory.addEventListener("change", () => {
  lastAlerted = false;
});
aiConsent.addEventListener("change", () => {
  describeButton.disabled = !aiConsent.checked || !activeSource || aiRequestPending;
  aiStatus.textContent = aiConsent.checked
    ? "When requested, the current image is sent to OpenRouter and may be processed by their AI provider."
    : "AI descriptions are optional. No image is sent unless you request one.";
});
describeButton.addEventListener("click", describeScene);
window.addEventListener("beforeunload", () => {
  stopCamera();
  if (uploadedObjectUrl) URL.revokeObjectURL(uploadedObjectUrl);
});

async function loadModel() {
  try {
    if (!window.tf || !window.cocoSsd) throw new Error("TensorFlow.js or COCO-SSD did not load.");
    await tf.ready();
    model = await cocoSsd.load({ base: "lite_mobilenet_v2" });
    cameraButton.disabled = false;
    setModelStatus("Model ready · enable the camera or upload an image", "ready");
  } catch (error) {
    console.error("Could not load the object detection model.", error);
    setModelStatus("Could not load the model. Check your connection and refresh.", "error");
  }
}

loadModel();
