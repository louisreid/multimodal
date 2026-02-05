# Phone camera + Gemini “what do you see?” app

A simple web app that streams your phone’s camera in the browser, captures frames, sends them to Google’s Gemini vision API, and streams back live text descriptions of what the camera sees.

## How it works

- **Phone/browser**: The page uses `getUserMedia()` to show the camera and captures a frame from a `<canvas>` as JPEG (optionally resized to 768px) when you tap **Describe** or on an interval in auto mode.
- **Backend**: A Node.js server receives the frame, calls Gemini’s vision API (`generateContentStream` with image + prompt), and streams the text response back.
- **Model**: Gemini **2.5 Flash** (multimodal, good speed/cost).

## Setup

1. **Get a Gemini API key**  
   Go to [Google AI Studio](https://aistudio.google.com/apikey), sign in, and create an API key.

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure the API key**  
   Copy the example env file and set your key:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set:
   ```env
   GEMINI_API_KEY=your_actual_key_here
   ```

4. **Start the server**
   ```bash
   npm start
   ```
   The app is served at `http://localhost:3000`.

## Using on your phone

- **Same Wi‑Fi**: Open `http://<your-computer-ip>:3000` on your phone (replace with your machine’s LAN IP). `getUserMedia` often works over HTTP on the same LAN, but not always.
- **HTTPS / tunnel**: For reliable camera access on a real phone, use a secure context:
  - **Option A**: Serve over HTTPS (e.g. local certificate or reverse proxy).
  - **Option B**: Use a tunnel (e.g. [ngrok](https://ngrok.com)): run `ngrok http 3000` and open the HTTPS URL it gives you on your phone.

## Project layout

| Path              | Purpose                                                                 |
|-------------------|-------------------------------------------------------------------------|
| `server.js`       | Express app: static files from `./public`, CORS, `POST /api/describe`  |
| `public/index.html` | Single page: video, canvas, Describe / auto-describe, result area     |
| `public/app.js`   | Camera capture, send frame to `/api/describe`, show streamed text      |
| `.env.example`    | Example env; copy to `.env` and set `GEMINI_API_KEY`                   |

## Security

- Keep `GEMINI_API_KEY` only in the backend (e.g. `.env`). Do not expose it to the browser.
