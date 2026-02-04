Proxy for local development

1. Install dependencies and start the proxy from the `Chatbot` folder:

```bash
cd Chatbot
npm install
npm start
```

2. The proxy will listen on `http://localhost:3001` by default.

3. In the browser, open your frontend over HTTP (not file://). If your frontend is served separately, ensure it can reach `http://localhost:3001`.

4. The proxy endpoint is `/proxy?url=ENCODED_URL`. Example:

```
http://localhost:3001/proxy?url=https%3A%2F%2Fwww.enaviya.com
```

Notes:
- This proxy is for local development and testing only. Do not use it in production without securing and caching responses.
- Node 18+ is recommended so the global `fetch` API is available.
