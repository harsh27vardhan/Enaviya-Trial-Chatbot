const express = require('express');
const cors = require('cors');

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());

app.get('/proxy', async (req, res) => {
  const target = req.query.url;
  if (!target) return res.status(400).send('missing url');
  try {
    const r = await fetch(target);
    const contentType = r.headers.get('content-type');
    res.set('Content-Type', contentType || 'text/plain');
    const body = await r.text();
    res.send(body);
  } catch (err) {
    res.status(500).send('fetch error: ' + err.message);
  }
});

app.listen(port, () => {
  console.log(`Proxy running on http://localhost:${port}/proxy?url=https://www.enaviya.com`);
});
