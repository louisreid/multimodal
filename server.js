import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.warn('Missing GEMINI_API_KEY in environment. Copy .env.example to .env and set your key.');
}

const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

const DESCRIBE_PROMPT = 'Describe what you see in one or two sentences. Be concise.';

const SAFETY_PROMPT = `You are an industrial safety analyst. Analyze this image for workplace/industrial safety.

Output ONLY valid JSON matching the schema. No other text.

1. **Active incidents** (emergency or accident in progress): fire, smoke, chemical spill, person injured or down, structural collapse, machinery in dangerous state, etc. Put each in \`incidents\` with \`description\`, and optionally \`location\` (e.g. "left", "center", "foreground") and/or \`bbox\` as [ymin, xmin, ymax, xmax] with values 0-1000 (normalized; multiply by 0.001 for 0-1 fraction of image).

2. **Potential risks** (hazards that could cause accidents): missing/incorrect PPE, trip/slip hazards, unguarded machinery, poor housekeeping, blocked exits, unsafe stacking, etc. Put each in \`risks\` with \`description\`, optional \`type\`, optional \`location\`, and optional \`bbox\` (same format as above).

3. Set \`overallRisk\` to: "clear" (no industrial context or no issues), "low", "medium", "high", or "incident" (active incident present).

4. Set \`summary\` to one short sentence describing the scene and safety status.

If the scene is not industrial or workplace (e.g. office, outdoors, home), set overallRisk to "clear" and use empty arrays for incidents and risks.`;

const SAFETY_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    overallRisk: {
      type: 'string',
      enum: ['clear', 'low', 'medium', 'high', 'incident'],
      description: 'Overall safety risk level',
    },
    summary: { type: 'string', description: 'One sentence summary' },
    incidents: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          location: { type: 'string' },
          bbox: {
            type: 'array',
            items: { type: 'number' },
            minItems: 4,
            maxItems: 4,
            description: 'Normalized [ymin, xmin, ymax, xmax] 0-1000',
          },
        },
        required: ['description'],
      },
    },
    risks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string' },
          description: { type: 'string' },
          location: { type: 'string' },
          bbox: {
            type: 'array',
            items: { type: 'number' },
            minItems: 4,
            maxItems: 4,
            description: 'Normalized [ymin, xmin, ymax, xmax] 0-1000',
          },
        },
        required: ['description'],
      },
    },
  },
  required: ['overallRisk', 'summary', 'incidents', 'risks'],
};

app.post('/api/analyze-safety', async (req, res) => {
  if (!ai) {
    return res.status(503).json({ error: 'Server not configured: GEMINI_API_KEY is missing.' });
  }

  let { image } = req.body;
  if (!image || typeof image !== 'string') {
    return res.status(400).json({ error: 'Request body must include { "image": "<base64>" }.' });
  }

  const base64 = image.replace(/^data:image\/\w+;base64,/, '').trim();

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          inlineData: {
            mimeType: 'image/jpeg',
            data: base64,
          },
        },
        { text: SAFETY_PROMPT },
      ],
      config: {
        responseMimeType: 'application/json',
        responseJsonSchema: SAFETY_RESPONSE_SCHEMA,
      },
    });

    const text = response?.text;
    if (!text) {
      return res.status(502).json({ error: 'No JSON in safety analysis response.' });
    }

    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      return res.status(502).json({ error: 'Invalid JSON from safety analysis.', raw: text });
    }

    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(json));
  } catch (err) {
    console.error('Gemini API error (safety):', err);
    const status = err?.status ?? (err?.message?.includes('429') ? 429 : 500);
    const isQuota = status === 429 || /quota|RESOURCE_EXHAUSTED|Too Many Requests/i.test(String(err?.message || ''));

    let retrySec = null;
    if (isQuota && typeof err?.message === 'string') {
      const match = err.message.match(/retry in ([\d.]+)s/i) || err.message.match(/"retryDelay":"(\d+)s"/);
      if (match) retrySec = Math.ceil(parseFloat(match[1]));
    }

    const friendlyMessage = isQuota
      ? `Rate limit reached. The free tier allows 5 requests per minute.${retrySec ? ` Try again in ${retrySec} seconds.` : ' Try again in a minute or use a longer interval.'}`
      : (err?.message || 'Gemini API request failed.');

    res.status(status).setHeader('Content-Type', 'application/json');
    if (retrySec) res.setHeader('Retry-After', String(retrySec));
    res.end(JSON.stringify({ error: friendlyMessage, retryAfterSeconds: retrySec }));
  }
});

app.post('/api/describe', async (req, res) => {
  if (!ai) {
    return res.status(503).json({ error: 'Server not configured: GEMINI_API_KEY is missing.' });
  }

  let { image } = req.body;
  if (!image || typeof image !== 'string') {
    return res.status(400).json({ error: 'Request body must include { "image": "<base64>" }.' });
  }

  // Strip data URL prefix if present
  const base64 = image.replace(/^data:image\/\w+;base64,/, '').trim();

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Transfer-Encoding', 'chunked');
  res.setHeader('Cache-Control', 'no-cache');
  res.flushHeaders?.();

  try {
    const stream = await ai.models.generateContentStream({
      model: 'gemini-2.5-flash',
      contents: [
        {
          inlineData: {
            mimeType: 'image/jpeg',
            data: base64,
          },
        },
        {
          text: DESCRIBE_PROMPT,
        },
      ],
    });

    for await (const chunk of stream) {
      const text = chunk.text;
      if (text) {
        res.write(text);
        if (typeof res.flush === 'function') res.flush();
      }
    }
  } catch (err) {
    console.error('Gemini API error:', err);
    const status = err?.status ?? (err?.message?.includes('429') ? 429 : 500);
    const isQuota = status === 429 || /quota|RESOURCE_EXHAUSTED|Too Many Requests/i.test(String(err?.message || ''));

    let retrySec = null;
    if (isQuota && typeof err?.message === 'string') {
      const match = err.message.match(/retry in ([\d.]+)s/i) || err.message.match(/"retryDelay":"(\d+)s"/);
      if (match) retrySec = Math.ceil(parseFloat(match[1]));
    }

    const friendlyMessage = isQuota
      ? `Rate limit reached. The free tier allows 5 requests per minute.${retrySec ? ` Try again in ${retrySec} seconds.` : ' Try again in a minute or use a longer interval.'}`
      : (err?.message || 'Gemini API request failed.');

    if (!res.headersSent) {
      res.status(status).setHeader('Content-Type', 'application/json');
      if (retrySec) res.setHeader('Retry-After', String(retrySec));
      res.end(JSON.stringify({ error: friendlyMessage, retryAfterSeconds: retrySec }));
    } else {
      res.write('\n\n' + friendlyMessage);
    }
  } finally {
    res.end();
  }
});

// Listen when not on Vercel (local dev)
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    if (!apiKey) console.warn('Set GEMINI_API_KEY in .env to use /api/describe and /api/analyze-safety');
  });
}

export default app;
