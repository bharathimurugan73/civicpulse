require('dotenv').config();
const express = require('express');
const path = require('path');
const fetch = require('node-fetch');
const fs = require('fs');

const app = express();
app.use(express.json({ limit: '20mb' }));

// ── DATABASE (JSON file) ──
const DB_PATH = path.join(__dirname, 'data', 'issues.json');

function readDB() {
  try {
    if (!fs.existsSync(path.join(__dirname, 'data'))) {
      fs.mkdirSync(path.join(__dirname, 'data'));
    }
    if (!fs.existsSync(DB_PATH)) {
      fs.writeFileSync(DB_PATH, '[]');
      return [];
    }
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch (e) {
    return [];
  }
}

function writeDB(data) {
  if (!fs.existsSync(path.join(__dirname, 'data'))) {
    fs.mkdirSync(path.join(__dirname, 'data'));
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// ── ISSUES API ──

// GET all issues (admin)
app.get('/api/issues', (req, res) => {
  const issues = readDB();
  res.json(issues);
});

// GET issues by user
app.get('/api/issues/user/:username', (req, res) => {
  const issues = readDB();
  const userIssues = issues.filter(i => i.user === req.params.username);
  res.json(userIssues);
});

// POST new issue
app.post('/api/issues', (req, res) => {
  const issues = readDB();
  const issue = {
    ...req.body,
    id: Date.now(),
    _dbId: Date.now().toString()
  };
  issues.push(issue);
  writeDB(issues);
  res.json({ success: true, issue });
});

// PATCH update issue (admin respond)
app.patch('/api/issues/:id', (req, res) => {
  const issues = readDB();
  const idx = issues.findIndex(i => String(i.id) === String(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'Issue not found' });
  issues[idx] = { ...issues[idx], ...req.body };
  writeDB(issues);
  res.json({ success: true, issue: issues[idx] });
});

// ── AI IMAGE VERIFICATION ──
app.post('/api/verify', async (req, res) => {
  try {
    const { messages, system } = req.body;

    const userContent = messages[0].content;
    const imagePart = userContent.find(c => c.type === 'image');
    const textPart  = userContent.find(c => c.type === 'text');

    const openRouterMessages = [];
    if (system) openRouterMessages.push({ role: 'system', content: system });

    const userContentParts = [];
    if (imagePart) {
      userContentParts.push({
        type: 'image_url',
        image_url: { url: `data:${imagePart.source.media_type};base64,${imagePart.source.data}` }
      });
    }
    if (textPart) userContentParts.push({ type: 'text', text: textPart.text });

    openRouterMessages.push({ role: 'user', content: userContentParts });

    const apiKey = process.env.OPENROUTER_API_KEY;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer': 'http://localhost:3000',
        'X-Title': 'CivicPulse'
      },
      body: JSON.stringify({ model: 'openrouter/auto', messages: openRouterMessages, max_tokens: 800, temperature: 0.2 }),
      signal: controller.signal
    });

    clearTimeout(timeout);
    const orData = await response.json();

    if (orData.error) {
      console.error('OpenRouter error:', orData.error.message);
      return res.status(500).json({ error: orData.error.message });
    }

    let text = orData?.choices?.[0]?.message?.content || '{}';
    text = text.replace(/```json|```/g, '').trim();
    res.json({ content: [{ type: 'text', text }] });

  } catch (err) {
    console.error('Server error:', err.message);
    if (err.name === 'AbortError' || err.message.includes('ECONNRESET') || err.message.includes('ENOTFOUND')) {
      return res.json({
        content: [{
          type: 'text',
          text: JSON.stringify({
            verdict: 'rejected', confidence: 0,
            is_real_photo: false, is_civic_issue: false, matches_category: false, severity_signal: 'low',
            checks: [
              { label: 'Real photograph', pass: false, note: 'Could not verify — network issue' },
              { label: 'Civic issue visible', pass: false, note: 'Manual review required' },
              { label: 'Matches reported category', pass: false, note: 'Manual review required' },
              { label: 'No manipulation detected', pass: false, note: 'Manual review required' }
            ],
            reason: 'AI verification unavailable due to network error. Please try again.'
          })
        }]
      });
    }
    res.status(500).json({ error: err.message });
  }
});

// ── PAGE ROUTES ──
app.get('/',           (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/index.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/user.html',  (req, res) => res.sendFile(path.join(__dirname, 'public', 'user.html')));
app.get('/admin.html', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`CivicPulse running -> http://localhost:${PORT}`);
});