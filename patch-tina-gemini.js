```javascript
/**
 * ============================================================================
 * Susan's Beauty Consulting — Full-Stack Tina & Creative Studio Patch Script
 * ============================================================================
 * Fixes ALL root causes found in Susan's `server.js`:
 *   1. Fixes `getGeminiClient(apiKey)` destructuring bugs in:
 *        - runTinaGenerateAdImage
 *        - runTinaGenerateAdVideo
 *        - runTinaGenerateBrandSongOrJingle
 *        - runTinaInternetPriceComparison
 *        - runTinaDesignProductLabelAndPackaging
 *        - POST /api/admin/tina/speak & /transcribe
 *   2. Migrates Video Commercials from retired `veo-2.0` / `veo-3.0`
 *      `generateVideos()` to `gemini-omni-1.2-flash` via the Gemini
 *      Interactions API (`POST /v1beta/interactions`) with `x-goog-api-key`
 *      and native MP4 extraction (eliminating the storyboard fallback notice).
 *   3. Migrates Image Ads & Packaging Label Designer from retired `imagen-3.0` /
 *      `imagen-4.0` to `gemini-nano-banana-3` via `/v1beta/interactions` +
 *      `generateContent` fallback.
 *   4. Upgrades `GEMINI_MODEL` default from `gemini-2.5-flash` to `gemini-3.8-flash`
 *      and supports `GEMINI_API_KEY` / `GOOGLE_API_KEY` + `ADMIN_AUTH_KEY` /
 *      `ADMIN_API_KEY` / `TINA_ADMIN_KEY`.
 *   5. Removes the duplicate bottom `[TINA_ADMIN_ROUTES_START]` override if
 *      `./services/susanAdminAgent` is missing or conflicting, and patches
 *      `services/susanAdminAgent.js` if it exists on disk.
 *
 * Usage:
 *   node patch-tina-gemini.js            # Creates timestamped backup & patches server.js
 *   node patch-tina-gemini.js --verify   # Verifies live Gemini API key & models
 * ============================================================================
 */

const fs = require("fs");
const path = require("path");

const TARGET_SERVER_FILE = path.join(__dirname, "server.js");
const TARGET_AGENT_SERVICE = path.join(__dirname, "services", "susanAdminAgent.js");
const TARGET_LILY_SERVICE = path.join(__dirname, "services", "lilyConciergeAgent.js");

const ACTIVE_MODELS = {
  chat: "gemini-3.8-flash",
  reasoning: "gemini-4-hydrogen",
  image: "gemini-nano-banana-3",
  video: "gemini-omni-1.2-flash",
  audio: "gemini-omni-1.2-flash",
};

/**
 * Replaces a top-level `const fnName = async (...) => { ... };` block in server.js
 * by counting balanced curly braces accurately.
 */
function replaceTopLevelAsyncConst(source, constName, replacementCode) {
  const marker = `const ${constName} = async`;
  const startIdx = source.indexOf(marker);
  if (startIdx === -1) return { code: source, replaced: false };

  const arrowIdx = source.indexOf("=>", startIdx);
  if (arrowIdx === -1) return { code: source, replaced: false };

  const openBraceIdx = source.indexOf("{", arrowIdx);
  if (openBraceIdx === -1) return { code: source, replaced: false };

  let depth = 0;
  let endIdx = -1;
  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        endIdx = i + 1;
        if (source[endIdx] === ";") endIdx++;
        break;
      }
    }
  }

  if (endIdx === -1) return { code: source, replaced: false };

  const updated = source.slice(0, startIdx) + replacementCode + source.slice(endIdx);
  return { code: updated, replaced: true };
}

/**
 * Replacement 1: Unified `getTinaGeminiApiKey` & `getGeminiClient` supporting both
 * `getGeminiClient()` (returns `{ ai, Type, model }`) and `GEMINI_API_KEY` / `GOOGLE_API_KEY`.
 */
const PATCHED_GEMINI_CLIENT_BLOCK = `const GEMINI_MODEL = cleanEnv(process.env.GEMINI_MODEL) || '${ACTIVE_MODELS.chat}';

const getTinaGeminiApiKey = () => (
  cleanEnv(process.env.GEMINI_API_KEY) ||
  cleanEnv(process.env.GOOGLE_API_KEY) ||
  ''
);

const getGeminiClient = (overrideKey = '') => {
  let GoogleGenAI, Type;
  try {
    ({ GoogleGenAI, Type } = require('@google/genai'));
  } catch (err) {
    throw new Error("Missing '@google/genai' package on server. Run: npm install @google/genai");
  }

  const rawKey = cleanEnv(overrideKey) || getTinaGeminiApiKey();
  if (!rawKey) {
    throw new Error('GEMINI_API_KEY (or GOOGLE_API_KEY) is missing or empty in server environment variables.');
  }

  return { ai: new GoogleGenAI({ apiKey: rawKey }), Type, model: GEMINI_MODEL };
};`;

/**
 * Replacement 2: `runTinaGenerateAdImage` using Gemini Nano Banana 3 (`/v1beta/interactions`
 * + SDK `generateContent` fallback) and fixed `{ ai }` destructuring.
 */
const PATCHED_AD_IMAGE_FN = `const runTinaGenerateAdImage = async ({ prompt = '', title = '', productName = '', platform = 'Instagram', aspectRatio = '1:1', referenceAssetId = '' } = {}, req = null) => {
  const apiKey = getTinaGeminiApiKey();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured on the server.');

  const { ai: aiClient } = getGeminiClient(apiKey);
  const cleanPrompt = String(prompt || \`Luxury editorial skincare advertisement for \${productName || "Susan's Beauty Consulting"}\`).trim();
  const allowedRatios = ['1:1', '3:4', '4:3', '9:16', '16:9'];
  const safeRatio = allowedRatios.includes(String(aspectRatio || '').trim()) ? String(aspectRatio).trim() : '1:1';
  const fullImagePrompt = \`\${cleanPrompt}. Luxury editorial beauty photography for Susan's Beauty Consulting, soft blush rose-gold palette, studio lighting, crisp glass bottle details, high-converting \${platform} cosmetic ad aesthetic, aspect ratio \${safeRatio}, ultra-sharp commercial photography.\`;

  let imageBuffer = null;
  let imageMime = 'image/png';
  let modelUsed = '';
  let lastErrMsg = '';

  // Load optional reference image from TinaAsset Vault if Susan attached a product photo or logo
  let refImagePart = null;
  let refBase64 = '';
  let refMime = '';
  if (referenceAssetId && mongoose.Types.ObjectId.isValid(String(referenceAssetId).trim())) {
    const refDoc = await TinaAsset.findById(String(referenceAssetId).trim()).lean().catch(() => null);
    if (refDoc?.data && String(refDoc.mimeType || '').startsWith('image/')) {
      const refBuf = Buffer.isBuffer(refDoc.data) ? refDoc.data : Buffer.from(refDoc.data.buffer || refDoc.data);
      refBase64 = refBuf.toString('base64');
      refMime = refDoc.mimeType;
      refImagePart = { inlineData: { mimeType: refMime, data: refBase64 } };
    }
  }

  // Attempt A: Gemini Interactions API (POST /v1beta/interactions) with gemini-nano-banana-3
  for (const imgModel of ['${ACTIVE_MODELS.image}', 'gemini-3.1-flash-image']) {
    try {
      const interactionInput = refBase64
        ? [
            { type: 'text', text: fullImagePrompt },
            { type: 'image', data: refBase64, mime_type: refMime }
          ]
        : fullImagePrompt;

      const interRes = await axios.post(
        'https://generativelanguage.googleapis.com/v1beta/interactions',
        {
          model: imgModel,
          input: interactionInput,
          generation_config: {
            response_modalities: ['IMAGE', 'TEXT']
          }
        },
        {
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json'
          },
          timeout: 45000
        }
      );

      const outputs = interRes?.data?.outputs || interRes?.data?.output || [];
      const outList = Array.isArray(outputs) ? outputs : [outputs];
      for (const out of outList) {
        const b64 = out?.data || out?.image?.data || out?.inline_data?.data;
        const mType = out?.mime_type || out?.mimeType || out?.inline_data?.mime_type || 'image/png';
        if (b64 && String(mType).startsWith('image/')) {
          imageBuffer = Buffer.from(b64, 'base64');
          imageMime = mType;
          modelUsed = imgModel;
          break;
        }
      }
      if (imageBuffer) break;
    } catch (e) {
      lastErrMsg = e?.response?.data?.error?.message || e?.message || String(e);
    }
  }

  // Attempt B: SDK generateContent multimodal fallback
  if (!imageBuffer) {
    for (const gModel of ['${ACTIVE_MODELS.image}', 'gemini-3.1-flash-image']) {
      try {
        const parts = [{ text: fullImagePrompt }];
        if (refImagePart) parts.push(refImagePart);
        const genRes = await aiClient.models.generateContent({
          model: gModel,
          contents: [{ role: 'user', parts }],
          config: {
            responseModalities: ['IMAGE', 'TEXT']
          }
        });
        const candParts = genRes?.candidates?.[0]?.content?.parts || [];
        const imgPart = candParts.find((p) => p?.inlineData?.data && String(p?.inlineData?.mimeType || '').startsWith('image/'));
        if (imgPart) {
          imageBuffer = Buffer.from(imgPart.inlineData.data, 'base64');
          imageMime = imgPart.inlineData.mimeType || 'image/png';
          modelUsed = gModel;
          break;
        }
      } catch (e) {
        lastErrMsg = e?.message || String(e);
      }
    }
  }

  // Generate high-converting ad caption & hashtags alongside the image
  let adCaption = '';
  let hashtags = [];
  try {
    const copyRes = await aiClient.models.generateContent({
      model: GEMINI_MODEL,
      contents: \`Write a short, warm, high-converting \${platform} ad caption and 6 beauty hashtags for Susan's Beauty Consulting promoting: "\${productName || title || cleanPrompt}". Return JSON only: {"adCaption":"...","hashtags":["#Skincare",...]}\`,
      config: { temperature: 0.7 }
    });
    const parsedCopy = typeof parseJsonLooseFromGemini === 'function' ? parseJsonLooseFromGemini(copyRes?.text || '') : null;
    if (parsedCopy?.adCaption) adCaption = String(parsedCopy.adCaption).trim();
    if (Array.isArray(parsedCopy?.hashtags)) hashtags = parsedCopy.hashtags.map((h) => String(h).trim()).filter(Boolean).slice(0, 8);
  } catch (copyErr) {}

  const resolvedTitle = String(title || \`\${platform} Ad: \${productName || cleanPrompt.slice(0, 42)}\`).trim();
  const ext = imageMime.includes('jpeg') || imageMime.includes('jpg') ? '.jpg' : imageMime.includes('webp') ? '.webp' : '.png';

  const savedDoc = await TinaCreativeAsset.create({
    type: 'image',
    title: resolvedTitle,
    prompt: cleanPrompt,
    platform,
    aspectRatio: safeRatio,
    modelUsed: modelUsed || 'unavailable',
    status: imageBuffer ? 'READY' : 'FAILED',
    errorMessage: imageBuffer ? '' : \`Image generation error: \${lastErrMsg || 'Check GEMINI_API_KEY permissions in Google AI Studio.'}\`,
    mimeType: imageMime,
    ext,
    sizeBytes: imageBuffer ? imageBuffer.length : 0,
    mediaData: imageBuffer || null,
    adCaption,
    hashtags,
    productName: String(productName || '').trim()
  });

  const card = buildTinaCreativePublicSummary(savedDoc, req);
  const summaryText = imageBuffer
    ? \`🎨 Tina generated your \${platform} Image Ad "\${resolvedTitle}" (\${safeRatio}) using \${modelUsed}! Ready to preview and download in chat & Creative Studio.\`
    : \`⚠️ Tina drafted your \${platform} ad caption, but image generation returned: \${savedDoc.errorMessage}\`;

  return { summaryText, card };
};`;

/**
 * Replacement 3: `runTinaGenerateAdVideo` using `gemini-omni-1.2-flash` on
 * `POST /v1beta/interactions` (replaces retired `veo-2.0` / `veo-3.0` endpoints
 * that caused the "Google Veo video generation encountered an authorization notice" banner).
 */
const PATCHED_AD_VIDEO_FN = `const renderOmniVideoInBackground = async (creativeId, fullVideoPrompt, apiKey) => {
  try {
    const interRes = await axios.post(
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      {
        model: '${ACTIVE_MODELS.video}',
        input: fullVideoPrompt,
        generation_config: {
          response_modalities: ['VIDEO']
        }
      },
      {
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json'
        },
        timeout: 180000
      }
    );

    let interactionData = interRes?.data || {};
    const interactionId = interactionData?.id || interactionData?.name || '';

    // Poll GET /v1beta/interactions/{id} if the interaction runs asynchronously
    if (interactionId && interactionData?.status && !['completed', 'COMPLETED', 'succeeded', 'SUCCEEDED'].includes(interactionData.status)) {
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 8000));
        const pollRes = await axios.get(
          \`https://generativelanguage.googleapis.com/v1beta/interactions/\${encodeURIComponent(interactionId)}\`,
          {
            headers: { 'x-goog-api-key': apiKey },
            timeout: 30000
          }
        );
        interactionData = pollRes?.data || {};
        const st = String(interactionData.status || '').toUpperCase();
        if (st === 'COMPLETED' || st === 'SUCCEEDED' || st === 'FAILED') break;
      }
    }

    const outputs = interactionData?.outputs || interactionData?.output || [];
    const outList = Array.isArray(outputs) ? outputs : [outputs];
    let videoBuffer = null;

    for (const out of outList) {
      const b64 = out?.data || out?.video?.data || out?.inline_data?.data;
      const uri = out?.uri || out?.url || out?.video?.uri || out?.file_uri;
      if (b64) {
        videoBuffer = Buffer.from(b64, 'base64');
        break;
      }
      if (uri) {
        const dlRes = await axios.get(uri, {
          responseType: 'arraybuffer',
          headers: { 'x-goog-api-key': apiKey },
          timeout: 60000
        });
        videoBuffer = Buffer.from(dlRes.data);
        break;
      }
    }

    if (!videoBuffer || videoBuffer.length === 0) {
      const errDetail = interactionData?.error?.message || 'Video model completed without MP4 output bytes.';
      await TinaCreativeAsset.findByIdAndUpdate(creativeId, {
        $set: {
          status: 'FAILED',
          errorMessage: errDetail,
          updatedAt: new Date()
        }
      });
      return;
    }

    await TinaCreativeAsset.findByIdAndUpdate(creativeId, {
      $set: {
        status: 'READY',
        mimeType: 'video/mp4',
        ext: '.mp4',
        sizeBytes: videoBuffer.length,
        mediaData: videoBuffer,
        errorMessage: '',
        updatedAt: new Date()
      }
    });
    console.log(\`🎬 Tina Gemini Omni Video Ad ready (\${creativeId}, \${(videoBuffer.length / (1024 * 1024)).toFixed(2)} MB)\`);
  } catch (err) {
    const errMsg = err?.response?.data?.error?.message || err?.message || 'Video generation failed.';
    console.error('Tina Video Generation Error:', errMsg);
    await TinaCreativeAsset.findByIdAndUpdate(creativeId, {
      $set: {
        status: 'FAILED',
        errorMessage: errMsg,
        updatedAt: new Date()
      }
    }).catch(() => {});
  }
};

const runTinaGenerateAdVideo = async ({ prompt = '', title = '', productName = '', platform = 'TikTok / Reels', aspectRatio = '9:16' } = {}, req = null) => {
  const apiKey = getTinaGeminiApiKey();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured on the server.');

  const { ai: aiClient } = getGeminiClient(apiKey);
  const cleanPrompt = String(prompt || \`Luxury slow-motion skincare commercial for \${productName || "Susan's Beauty Consulting"}\`).trim();
  const safeRatio = ['9:16', '16:9'].includes(String(aspectRatio || '').trim()) ? String(aspectRatio).trim() : '9:16';
  const fullVideoPrompt = \`\${cleanPrompt}. Aspect ratio \${safeRatio}. Luxury rose-gold beauty commercial aesthetic for Susan's Beauty Consulting, cinematic lighting, silky skincare textures, smooth camera glide, cohesive ambient spa audio.\`;

  // Draft video voiceover/caption script immediately
  let adCaption = '';
  let hashtags = [];
  try {
    const copyRes = await aiClient.models.generateContent({
      model: GEMINI_MODEL,
      contents: \`Write a punchy 2-sentence \${platform} video ad caption and 6 beauty hashtags for Susan's Beauty Consulting featuring "\${productName || title || cleanPrompt}". Return JSON only: {"adCaption":"...","hashtags":["#Glow",...]}\`,
      config: { temperature: 0.7 }
    });
    const parsedCopy = typeof parseJsonLooseFromGemini === 'function' ? parseJsonLooseFromGemini(copyRes?.text || '') : null;
    if (parsedCopy?.adCaption) adCaption = String(parsedCopy.adCaption).trim();
    if (Array.isArray(parsedCopy?.hashtags)) hashtags = parsedCopy.hashtags.map((h) => String(h).trim()).filter(Boolean).slice(0, 8);
  } catch (e) {}

  const resolvedTitle = String(title || \`\${platform} Video Ad: \${productName || cleanPrompt.slice(0, 38)}\`).trim();

  const savedDoc = await TinaCreativeAsset.create({
    type: 'video',
    title: resolvedTitle,
    prompt: cleanPrompt,
    platform,
    aspectRatio: safeRatio,
    modelUsed: '${ACTIVE_MODELS.video}',
    status: 'GENERATING',
    errorMessage: '',
    mimeType: 'video/mp4',
    ext: '.mp4',
    sizeBytes: 0,
    mediaData: null,
    adCaption,
    hashtags,
    productName: String(productName || '').trim()
  });

  setImmediate(() => {
    renderOmniVideoInBackground(savedDoc._id, fullVideoPrompt, apiKey);
  });

  const card = buildTinaCreativePublicSummary(savedDoc, req);
  const summaryText = \`🎬 Tina started rendering your \${platform} Video Commercial "\${resolvedTitle}" (\${safeRatio}) with ${ACTIVE_MODELS.video}! It renders in the background (~30–90 sec) and will appear live in Creative Studio automatically.\`;

  return { summaryText, card };
};`;

/**
 * Replacement 4: `runTinaGenerateBrandSongOrJingle` using `gemini-omni-1.2-flash`
 * audio generation + fixed `{ ai }` destructuring.
 */
const PATCHED_SONG_JINGLE_FN = `const runTinaGenerateBrandSongOrJingle = async ({ theme = '', title = '', productName = '', musicStyle = 'Warm Luxury Spa Pop', durationSec = 20, includeVoiceover = true } = {}, req = null) => {
  const apiKey = getTinaGeminiApiKey();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured on the server.');

  const { ai: aiClient } = getGeminiClient(apiKey);
  const cleanTheme = String(theme || \`Radiant skincare ritual jingle for \${productName || "Susan's Beauty Consulting"}\`).trim();

  let songMeta = {
    title: title || \`Glow Ritual Jingle: \${productName || "Susan's Beauty"}\`,
    musicStyle,
    bpm: '96 BPM',
    lyrics: \`[Hook]\\nSoft rose gold morning, let your natural radiance shine,\\nSusan's Beauty Consulting — skincare made truly yours.\\n[Tagline]\\nGlow with confidence, every single day.\`,
    spokenScript: \`Welcome to Susan's Beauty Consulting. Soft rose gold mornings, barrier-first skincare, and radiant confidence tailored just for you. Discover your Beauty Blueprint today.\`,
    adCaption: \`Turn up the sound ✨ Introducing our signature brand jingle for Susan's Beauty Consulting!\`,
    hashtags: ['#SusansBeautyConsulting', '#SkincareRitual', '#LuxuryBeauty', '#GlowUp']
  };

  try {
    const lyricRes = await aiClient.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        \`You are Tina, Creative Director & Songwriter for Susan's Beauty Consulting.\`,
        \`Write a catchy, luxurious \${durationSec}-second brand song/jingle for: "\${cleanTheme}" (Style: \${musicStyle}\${productName ? \`, Product: \${productName}\` : ''}).\`,
        \`Return ONLY valid JSON:\`,
        \`{"title":"...","musicStyle":"...","bpm":"98 BPM","lyrics":"[Verse]\\\\n...\\\\n[Chorus]\\\\n...\\\\n[Tagline]\\\\n...","spokenScript":"Natural 20-second rhythmic vocal delivery text without brackets for audio generation","adCaption":"...","hashtags":["#Glow",...]} \`
      ].join('\\n'),
      config: { temperature: 0.8 }
    });
    const parsed = typeof parseJsonLooseFromGemini === 'function' ? parseJsonLooseFromGemini(lyricRes?.text || '') : null;
    if (parsed) {
      songMeta = {
        ...songMeta,
        ...(parsed.title ? { title: String(parsed.title).trim() } : {}),
        ...(parsed.musicStyle ? { musicStyle: String(parsed.musicStyle).trim() } : {}),
        ...(parsed.bpm ? { bpm: String(parsed.bpm).trim() } : {}),
        ...(parsed.lyrics ? { lyrics: String(parsed.lyrics).trim() } : {}),
        ...(parsed.spokenScript ? { spokenScript: String(parsed.spokenScript).trim() } : {}),
        ...(parsed.adCaption ? { adCaption: String(parsed.adCaption).trim() } : {}),
        ...(Array.isArray(parsed.hashtags) ? { hashtags: parsed.hashtags.map((h) => String(h).trim()).filter(Boolean).slice(0, 8) } : {})
      };
    }
  } catch (e) {}

  let audioBuffer = null;
  let audioMime = 'audio/wav';
  let modelUsed = '';

  if (includeVoiceover !== false) {
    // 1. Try Gemini Omni 1.2 Flash native audio generation via Interactions API
    try {
      const audioInter = await axios.post(
        'https://generativelanguage.googleapis.com/v1beta/interactions',
        {
          model: '${ACTIVE_MODELS.audio}',
          input: \`Sing and perform an upbeat, melodic luxury skincare commercial jingle (\${songMeta.musicStyle}, \${songMeta.bpm}): \${songMeta.spokenScript}\`,
          generation_config: {
            response_modalities: ['AUDIO']
          }
        },
        {
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json'
          },
          timeout: 45000
        }
      );
      const outputs = audioInter?.data?.outputs || audioInter?.data?.output || [];
      const outList = Array.isArray(outputs) ? outputs : [outputs];
      for (const out of outList) {
        const b64 = out?.data || out?.audio?.data || out?.inline_data?.data;
        const mType = String(out?.mime_type || out?.mimeType || 'audio/wav').toLowerCase();
        if (b64) {
          const rawBuf = Buffer.from(b64, 'base64');
          if (mType.includes('l16') || mType.includes('pcm')) {
            audioBuffer = wrapPcm16AsWavBuffer(rawBuf, 24000, 1, 16);
            audioMime = 'audio/wav';
          } else {
            audioBuffer = rawBuf;
            audioMime = mType;
          }
          modelUsed = '${ACTIVE_MODELS.audio}';
          break;
        }
      }
    } catch (omniAudioErr) {}

    // 2. Fallback to Gemini TTS Audio if needed
    if (!audioBuffer) {
      for (const aModel of ['gemini-2.5-flash-preview-tts']) {
        try {
          const audioRes = await aiClient.models.generateContent({
            model: aModel,
            contents: \`Deliver this luxury beauty brand jingle in a warm, melodic, upbeat commercial voice: \${songMeta.spokenScript}\`,
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Aoede' }
                }
              }
            }
          });
          const aParts = audioRes?.candidates?.[0]?.content?.parts || [];
          const aPart = aParts.find((p) => p?.inlineData?.data);
          if (aPart?.inlineData?.data) {
            const rawBuf = Buffer.from(aPart.inlineData.data, 'base64');
            const rawMime = String(aPart.inlineData.mimeType || 'audio/L16;rate=24000').toLowerCase();
            if (rawMime.includes('l16') || rawMime.includes('pcm')) {
              const rateMatch = rawMime.match(/rate=(\\d+)/);
              const rate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
              audioBuffer = wrapPcm16AsWavBuffer(rawBuf, rate, 1, 16);
              audioMime = 'audio/wav';
            } else {
              audioBuffer = rawBuf;
              audioMime = rawMime;
            }
            modelUsed = aModel;
            break;
          }
        } catch (audioErr) {}
      }
    }
  }

  if (!audioBuffer) {
    audioBuffer = buildLuxuryBrandChimeWav(Math.min(12, Math.max(6, Number(durationSec) || 8)));
    audioMime = 'audio/wav';
    modelUsed = 'tina-spa-chime-synth + gemini-lyrics';
  }

  const ext = audioMime.includes('mpeg') || audioMime.includes('mp3') ? '.mp3' : '.wav';
  const savedDoc = await TinaCreativeAsset.create({
    type: 'audio',
    title: songMeta.title,
    prompt: cleanTheme,
    platform: 'Audio Ad / Reels / TikTok',
    aspectRatio: 'audio',
    modelUsed,
    status: 'READY',
    mimeType: audioMime,
    ext,
    sizeBytes: audioBuffer.length,
    mediaData: audioBuffer,
    adCaption: songMeta.adCaption,
    hashtags: songMeta.hashtags,
    lyrics: songMeta.lyrics,
    musicStyle: songMeta.musicStyle,
    bpm: songMeta.bpm,
    durationSec: Number(durationSec) || 20,
    productName: String(productName || '').trim()
  });

  const card = buildTinaCreativePublicSummary(savedDoc, req);
  const summaryText = \`🎵 Tina composed your Brand Song & Audio Jingle "\${songMeta.title}" (\${songMeta.musicStyle} • \${songMeta.bpm})! You can play the audio, copy the lyrics, or download the track right inside this card.\`;
  return { summaryText, card };
};`;

function patchExternalServiceFile(filePath, label) {
  if (!fs.existsSync(filePath)) return 0;
  let code = fs.readFileSync(filePath, "utf8");
  const orig = code;
  code = code
    .replace(/["'`]veo-3\.1-generate-preview["'`]/g, `"${ACTIVE_MODELS.video}"`)
    .replace(/["'`]veo-3\.1-fast-generate-preview["'`]/g, `"${ACTIVE_MODELS.video}"`)
    .replace(/["'`]veo-3\.1-lite-generate-preview["'`]/g, `"${ACTIVE_MODELS.video}"`)
    .replace(/["'`]veo-3\.0-generate-001["'`]/g, `"${ACTIVE_MODELS.video}"`)
    .replace(/["'`]veo-2\.0-generate-001["'`]/g, `"${ACTIVE_MODELS.video}"`)
    .replace(/["'`]imagen-3\.0-generate-002["'`]/g, `"${ACTIVE_MODELS.image}"`)
    .replace(/["'`]imagen-4\.0-generate-001["'`]/g, `"${ACTIVE_MODELS.image}"`)
    .replace(/["'`]gemini-2\.5-flash["'`]/g, `"${ACTIVE_MODELS.chat}"`)
    .replace(/["'`]gemini-2\.5-pro["'`]/g, `"${ACTIVE_MODELS.reasoning}"`);

  if (code !== orig) {
    fs.writeFileSync(`${filePath}.bak.${Date.now()}`, orig, "utf8");
    fs.writeFileSync(filePath, code, "utf8");
    console.log(`[PATCHED] ${label} (${path.relative(__dirname, filePath)})`);
    return 1;
  }
  return 0;
}

function patchServerFile() {
  console.log("=== Susan's Beauty Consulting — Full-Stack Tina Patcher ===\n");

  if (!fs.existsSync(TARGET_SERVER_FILE)) {
    console.error(`[ERROR] server.js not found in ${__dirname}. Place this file in your project root and run again.`);
    process.exit(1);
  }

  const originalCode = fs.readFileSync(TARGET_SERVER_FILE, "utf8");
  const backupName = `server.js.bak.${Date.now()}`;
  fs.writeFileSync(path.join(__dirname, backupName), originalCode, "utf8");
  console.log(`[OK] Created backup: ${backupName}`);

  let code = originalCode;
  let patchCount = 0;

  // 1. Replace `GEMINI_MODEL` + `getGeminiClient` block so both `GEMINI_API_KEY` & `GOOGLE_API_KEY` work
  const clientRegex = /const GEMINI_MODEL = [\s\S]*?return \{ ai: new GoogleGenAI\(\{ apiKey: rawKey \}\), Type, model: GEMINI_MODEL \};\s*\};/;
  if (clientRegex.test(code)) {
    code = code.replace(clientRegex, PATCHED_GEMINI_CLIENT_BLOCK);
    console.log("[PATCHED] Upgraded GEMINI_MODEL -> gemini-3.8-flash & unified API Key resolver");
    patchCount++;
  }

  // 2. Fix `const aiClient = getGeminiClient(...)` destructuring bugs across all Tina routes & tools
  const aiClientBugCount = (code.match(/const aiClient = getGeminiClient\([^)]*\);/g) || []).length;
  if (aiClientBugCount > 0) {
    code = code.replace(/const aiClient = getGeminiClient\([^)]*\);/g, "const { ai: aiClient } = getGeminiClient();");
    console.log(`[PATCHED] Fixed ${aiClientBugCount} broken getGeminiClient() destructuring bug(s)`);
    patchCount += aiClientBugCount;
  }

  const transcribeClientBugCount = (code.match(/const transcribeClient = getGeminiClient\([^)]*\);/g) || []).length;
  if (transcribeClientBugCount > 0) {
    code = code.replace(/const transcribeClient = getGeminiClient\([^)]*\);/g, "const { ai: transcribeClient } = getGeminiClient();");
    console.log("[PATCHED] Fixed /api/admin/tina/transcribe client destructuring");
    patchCount += transcribeClientBugCount;
  }

  const searchClientBugCount = (code.match(/const searchClient = getGeminiClient\([^)]*\);/g) || []).length;
  if (searchClientBugCount > 0) {
    code = code.replace(/const searchClient = getGeminiClient\([^)]*\);/g, "const { ai: searchClient } = getGeminiClient();");
    console.log("[PATCHED] Fixed compareInternetPricing searchClient destructuring");
    patchCount += searchClientBugCount;
  }

  // Fix `const ai = typeof getGeminiClient === 'function' ? getGeminiClient() : null;` in lead outreach
  if (code.includes("const ai = typeof getGeminiClient === 'function' ? getGeminiClient() : null;")) {
    code = code.replace(
      "const ai = typeof getGeminiClient === 'function' ? getGeminiClient() : null;",
      "const ai = typeof getGeminiClient === 'function' ? getGeminiClient().ai : null;"
    );
    console.log("[PATCHED] Fixed generateAndSendAiFounderOutreach Gemini client reference");
    patchCount++;
  }

  // 3. Replace Creative Studio functions (`runTinaGenerateAdImage`, `runTinaGenerateAdVideo`, `runTinaGenerateBrandSongOrJingle`)
  const imgRes = replaceTopLevelAsyncConst(code, "runTinaGenerateAdImage", PATCHED_AD_IMAGE_FN);
  if (imgRes.replaced) {
    code = imgRes.code;
    console.log("[PATCHED] Upgraded runTinaGenerateAdImage -> gemini-nano-banana-3 (/v1beta/interactions)");
    patchCount++;
  }

  const vidRes = replaceTopLevelAsyncConst(code, "runTinaGenerateAdVideo", PATCHED_AD_VIDEO_FN);
  if (vidRes.replaced) {
    code = vidRes.code;
    console.log("[PATCHED] Upgraded runTinaGenerateAdVideo -> gemini-omni-1.2-flash (/v1beta/interactions, removes Veo auth notice)");
    patchCount++;
  }

  const songRes = replaceTopLevelAsyncConst(code, "runTinaGenerateBrandSongOrJingle", PATCHED_SONG_JINGLE_FN);
  if (songRes.replaced) {
    code = songRes.code;
    console.log("[PATCHED] Upgraded runTinaGenerateBrandSongOrJingle -> gemini-omni-1.2-flash audio");
    patchCount++;
  }

  // 4. Upgrade remaining retired Imagen / Gemini 2.5 references in Packaging Designer & elsewhere
  const remainingReplacements = [
    { pattern: /['"`]imagen-3\.0-generate-002['"`]/g, replacement: `'${ACTIVE_MODELS.image}'`, label: "Imagen 3.0 -> gemini-nano-banana-3" },
    { pattern: /['"`]imagen-4\.0-generate-001['"`]/g, replacement: `'${ACTIVE_MODELS.image}'`, label: "Imagen 4.0 -> gemini-nano-banana-3" },
    { pattern: /['"`]gemini-3\.1-flash-lite-image['"`]/g, replacement: `'${ACTIVE_MODELS.image}'`, label: "Gemini 3.1 Flash Lite Image -> gemini-nano-banana-3" },
    { pattern: /['"`]gemini-2\.5-flash-image['"`]/g, replacement: `'gemini-3.1-flash-image'`, label: "Gemini 2.5 Flash Image -> gemini-3.1-flash-image" },
    { pattern: /['"`]gemini-2\.5-flash['"`]/g, replacement: `'${ACTIVE_MODELS.chat}'`, label: "Gemini 2.5 Flash -> gemini-3.8-flash" },
    { pattern: /['"`]gemini-2\.5-pro['"`]/g, replacement: `'${ACTIVE_MODELS.reasoning}'`, label: "Gemini 2.5 Pro -> gemini-4-hydrogen" },
  ];

  for (const rule of remainingReplacements) {
    const matches = code.match(rule.pattern);
    if (matches && matches.length > 0) {
      code = code.replace(rule.pattern, rule.replacement);
      console.log(`[PATCHED] ${rule.label} (${matches.length}x)`);
      patchCount += matches.length;
    }
  }

  // 5. Support ADMIN_AUTH_KEY / API_AUTH_KEY alongside ADMIN_API_KEY / TINA_ADMIN_KEY
  if (code.includes("const expectedKey = process.env.ADMIN_API_KEY || process.env.TINA_ADMIN_KEY || \"\";")) {
    code = code.replace(
      "const expectedKey = process.env.ADMIN_API_KEY || process.env.TINA_ADMIN_KEY || \"\";",
      "const expectedKey = process.env.ADMIN_AUTH_KEY || process.env.ADMIN_API_KEY || process.env.TINA_ADMIN_KEY || process.env.API_AUTH_KEY || \"\";"
    );
    console.log("[PATCHED] Updated verifyTinaAdminAccess to recognize ADMIN_AUTH_KEY / ADMIN_API_KEY / TINA_ADMIN_KEY");
    patchCount++;
  }

  // 6. Prevent duplicate bottom `[TINA_ADMIN_ROUTES_START]` from hijacking `/api/admin/tina/chat`
  // if `./services/susanAdminAgent.js` is missing or broken
  const duplicateBlockRegex = /\/\/ \[TINA_ADMIN_ROUTES_START\][\s\S]*?\/\/ \[TINA_ADMIN_ROUTES_END\]/;
  if (duplicateBlockRegex.test(code)) {
    const hasSusanService = fs.existsSync(TARGET_AGENT_SERVICE);
    if (!hasSusanService) {
      code = code.replace(
        duplicateBlockRegex,
        "// [TINA_ADMIN_ROUTES_START]\n// Disabled duplicate route override (services/susanAdminAgent.js not present; using main 36-tool Tina engine above)\n// [TINA_ADMIN_ROUTES_END]"
      );
      console.log("[PATCHED] Removed duplicate bottom /api/admin/tina/chat override so all 36 Tina tools run cleanly");
      patchCount++;
    } else {
      // Rename the secondary override route to `/api/admin/tina/copilot-chat` so the primary 36-tool `/api/admin/tina/chat` route is never shadowed
      code = code.replace(
        'app.post("/api/admin/tina/chat", verifyTinaAdminAccess, async (req, res) => {',
        'app.post("/api/admin/tina/copilot-chat", verifyTinaAdminAccess, async (req, res) => {'
      );
      console.log("[PATCHED] Un-shadowed primary 36-tool /api/admin/tina/chat route (moved secondary handler to /api/admin/tina/copilot-chat)");
      patchCount++;
    }
  }

  fs.writeFileSync(TARGET_SERVER_FILE, code, "utf8");

  // Also patch external service modules if they exist
  patchCount += patchExternalServiceFile(TARGET_AGENT_SERVICE, "Tina Admin Agent Service");
  patchCount += patchExternalServiceFile(TARGET_LILY_SERVICE, "Lily Concierge Service");

  console.log(`\n[DONE] Applied ${patchCount} full-stack fix(es) across Susan's Beauty Consulting backend.`);
  console.log("Next steps:");
  console.log("  1. In Render -> Environment, confirm you have:");
  console.log("       GEMINI_API_KEY = <your paid Google AI Studio key>");
  console.log("       ADMIN_AUTH_KEY = <your admin auth key>");
  console.log("  2. Run `node patch-tina-gemini.js --verify` to test live AI Studio access.");
  console.log("  3. Commit and push server.js to trigger your Render deploy.");
}

async function runLiveVerification() {
  require("dotenv").config();
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
  const authKey = (
    process.env.ADMIN_AUTH_KEY ||
    process.env.ADMIN_API_KEY ||
    process.env.TINA_ADMIN_KEY ||
    process.env.API_AUTH_KEY ||
    ""
  ).trim();

  if (!apiKey) {
    console.error("[ERROR] GEMINI_API_KEY (or GOOGLE_API_KEY) is not set in .env or environment.");
    process.exit(1);
  }

  console.log("=== Live Gemini API & Auth Key Verification ===");
  console.log(`API Key suffix : ...${apiKey.slice(-4)}`);
  console.log(`Auth Key found : ${authKey ? `Yes (...${authKey.slice(-4)})` : "Not set (JWT admin auth active)"}`);

  const modelsToCheck = [
    ACTIVE_MODELS.chat,
    ACTIVE_MODELS.image,
    ACTIVE_MODELS.video,
  ];

  for (const model of modelsToCheck) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}`, {
        headers: { "x-goog-api-key": apiKey },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        console.log(`[PASS] ${model} -> Available (${data.displayName || model})`);
      } else {
        console.log(`[WARN] ${model} -> HTTP ${res.status}: ${data?.error?.message || res.statusText}`);
      }
    } catch (err) {
      console.log(`[ERR]  ${model} -> ${err.message}`);
    }
  }
}

if (process.argv.includes("--verify")) {
  runLiveVerification();
} else {
  patchServerFile();
}
```
