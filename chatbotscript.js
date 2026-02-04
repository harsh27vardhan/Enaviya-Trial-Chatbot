const OPENROUTER_API_KEY = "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";
const MODEL = "stepfun/step-3.5-flash:free";
let company_data = null;
const PROXY_BASE = "http://localhost:3001/proxy?url=";

// Role / behavior for the chatbot: short, precise, professional
const BOT_ROLE_PROMPT = `You are Enaviya Assistant — a concise, professional chatbot for Enaviya.\nRespond directly and succinctly using short, precise sentences (preferably 1-2 sentences). Do NOT prepend or append meta-phrases such as "Based on the provided information", "As an AI", "According to the provided data", or similar. Use the provided company site content when relevant to answer company-related questions. If asked "who are you", reply exactly: "I am Enaviya Assistant — a concise helper for Enaviya-related questions." If you don't know the answer, reply "I don't know" and suggest contacting Enaviya support. Always avoid verbose hedging; answer directly.`;

let messages = [
  { role: 'system', content: BOT_ROLE_PROMPT }
];
let lastAssistantMessage = null;
let company_knowledge = null;
const KNOWLEDGE_CHAR_LIMIT = 3000; // trim to avoid huge system prompt/token limits
// Queue to serialize requests and avoid spamming the model
let requestQueue = [];
let processingQueue = false;
let typingElem = null;

const UNAUTHORIZED_REPLY = "I'm not authorised to answer question out of the organization.";

// Heuristic to decide whether a user's question is related to Enaviya/company
function isCompanyRelated(text) {
  if (!text || typeof text !== 'string') return false;
  const lower = text.toLowerCase().replace(/[’']/g, "'");

  // Always allow direct Enaviya references or introspective assistant queries
  if (lower.includes('enaviya') || lower.includes('enaviya.com')) return true;
  if (/who (are|r) you/.test(lower) || /who am i/.test(lower)) return true;

  // Keyword whitelist for common company questions
  const keywords = ['customer','customers','industry','industries','mission','vision','ai','automation','product','service','services','pricing','support','contact','careers','jobs','international','clients','partners'];
  for (const k of keywords) {
    if (lower.includes(k)) return !!company_knowledge || lower.includes('enaviya');
  }

  // Fallback: check if tokens appear in company_knowledge (simple relevance check)
  if (company_knowledge) {
    const kn = company_knowledge.toLowerCase();
    const tokens = Array.from(new Set(lower.split(/\W+/).filter(t => t.length > 3)));
    for (const tok of tokens) {
      if (kn.includes(tok)) return true;
    }
  }

  return false;
}

function sanitizeText(text) {
  if (typeof text !== 'string') return text;
  let t = text.replace(/[#*]/g, '');
  // Remove common assistant boilerplate phrases introduced by models
  t = t.replace(/based on (the )?provided (information|details)[\s,:-]*/gi, '');
  t = t.replace(/as an ai[,:\s]*/gi, '');
  t = t.replace(/according to (the )?provided (information|details)[\s,:-]*/gi, '');
  // Trim leading/trailing whitespace
  return t.trim();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function postWithRetries(url, payload, maxRetries = 4) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (resp.ok) {
        return await resp.json();
      }

      if (resp.status === 429 && attempt < maxRetries) {
        const retryAfter = resp.headers.get('Retry-After');
        let waitMs = 1000 * Math.pow(2, attempt);
        if (retryAfter) {
          const parsed = parseInt(retryAfter, 10);
          if (!isNaN(parsed)) waitMs = parsed * 1000;
        }
        await sleep(waitMs + Math.floor(Math.random() * 300));
        continue;
      }

      const text = await resp.text();
      const err = new Error('Request failed: ' + resp.status + ' ' + resp.statusText + ' - ' + text);
      err.status = resp.status;
      throw err;

    } catch (e) {
      if (e instanceof TypeError && attempt < maxRetries) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }
      throw e;
    }
  }
  throw new Error('Max retries reached');
}

// Greetings and goodbye support
const GREETING_MESSAGES = [
  "Hello — I'm Enaviya Assistant. How can I help regarding Enaviya?",
  "Hi there — Enaviya Assistant here. Ask me about Enaviya products or support."
];
const GOODBYE_MESSAGES = [
  "Goodbye — feel free to reach out to Enaviya support if needed.",
  "Thanks! Contact Enaviya support for further help."
];

function chooseRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function isGreeting(text) {
  if (!text) return false;
  return /\b(hi|hello|hey|good morning|good afternoon|good evening)\b/i.test(text);
}

function isGoodbye(text) {
  if (!text) return false;
  return /\b(bye|goodbye|see you|farewell|take care)\b/i.test(text);
}

// Ensure assistant replies are short and precise as a fallback
function enforceBrevity(text, maxSentences = 2, maxChars = 300) {
  if (typeof text !== 'string') return text;
  // Normalize whitespace
  const normalized = text.replace(/\s+/g, ' ').trim();
  // Split into sentences (simple heuristic)
  const parts = normalized.split(/(?<=[\.\!?])\s+/);
  let trimmed = parts.slice(0, maxSentences).join(' ');
  if (trimmed.length > maxChars) {
    trimmed = trimmed.slice(0, maxChars).trim();
    if (!/[\.\!?]$/.test(trimmed)) trimmed = trimmed.replace(/[,;:]?\s*[^\s]*$/, '');
    trimmed = trimmed + '...';
  }
  return trimmed || normalized.slice(0, maxChars);
}

$(document).ready(async function() {
  try {
    company_data = await $.ajax({
      url: PROXY_BASE + encodeURIComponent("https://www.enaviya.com"),
      method: "GET"
    });
    console.log(company_data);

    // Parse HTML string into plain text to use as knowledge for the chatbot
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(company_data, 'text/html');
      const rawText = doc.body ? doc.body.innerText : String(company_data);
      company_knowledge = rawText.replace(/\s+/g, ' ').trim().slice(0, KNOWLEDGE_CHAR_LIMIT);
      console.log('Company knowledge loaded (' + company_knowledge.length + ' chars)');
    } catch (parseErr) {
      console.error('Error parsing company HTML:', parseErr);
    }

  } catch (err) {
    console.error('Company data fetch error:', err);
  }
  // Show an initial assistant greeting
  try {
    addMessage("assistant", chooseRandom(GREETING_MESSAGES));
  } catch (e) {
    // ignore if addMessage not available yet
  }
});
  function addMessage(role, text) {
    try {
      const now = new Date();
      const timeStr = now.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});

      const wrapper = $("<div>").addClass("message").addClass(role);
      const bubble = $("<div>").addClass("bubble").text(text);
      const meta = $("<div>").addClass("meta");
      const ts = $("<div>").addClass("timestamp").text(timeStr);

      meta.append(ts);
      wrapper.append(bubble).append(meta);

      $("#chat").append(wrapper);
      // trigger entrance animation
      setTimeout(() => wrapper.addClass('show'), 20);
      $("#chat").scrollTop($("#chat")[0].scrollHeight);
    } catch (e) {
      // fallback to simple text append on any error
      const div = $("<div>").addClass("message").addClass(role).text(text);
      $("#chat").append(div);
      $("#chat").scrollTop($("#chat")[0].scrollHeight);
    }
  }

  function showTyping() {
    if (typingElem) return;
    typingElem = $("<div>").addClass("message assistant typing");
    const bubble = $("<div>").addClass("bubble");
    bubble.append('<span class="dot"></span><span class="dot"></span><span class="dot"></span>');
    const meta = $("<div>").addClass("meta");
    meta.append($("<div>").addClass("timestamp").text('...'));
    typingElem.append(bubble).append(meta);
    $("#chat").append(typingElem);
    setTimeout(() => typingElem.addClass('show'), 20);
    $("#chat").scrollTop($("#chat")[0].scrollHeight);
  }

  function hideTyping() {
    if (!typingElem) return;
    typingElem.removeClass('show');
    setTimeout(() => { if (typingElem) typingElem.remove(); typingElem = null; }, 220);
  }

  // Internal worker that performs a single send; it will rethrow errors for queue handling
  async function sendMessageInternal(userText) {
    $("#sendBtn").prop("disabled", true);

    // show user's message immediately
    addMessage("user", userText);
    // show typing indicator while we prepare/send
    showTyping();
    // indicate sending on the button
    const $btn = $("#sendBtn");
    const oldBtnText = $btn.html();
    $btn.html('Sending...');

    // Handle greetings and goodbyes locally
    if (isGreeting(userText)) {
      // small delay to emulate typing
      setTimeout(() => {
        hideTyping();
        addMessage("assistant", chooseRandom(GREETING_MESSAGES));
        $btn.html(oldBtnText);
        $("#sendBtn").prop("disabled", false);
      }, 700 + Math.random() * 600);
      return;
    }
    if (isGoodbye(userText)) {
      setTimeout(() => {
        hideTyping();
        addMessage("assistant", chooseRandom(GOODBYE_MESSAGES));
        $btn.html(oldBtnText);
        $("#sendBtn").prop("disabled", false);
      }, 700 + Math.random() * 600);
      return;
    }
    // Restrict to company-related questions only
    if (!isCompanyRelated(userText)) {
      setTimeout(() => {
        hideTyping();
        addMessage("assistant", UNAUTHORIZED_REPLY);
        $btn.html(oldBtnText);
        $("#sendBtn").prop("disabled", false);
      }, 400 + Math.random() * 400);
      return;
    }

    // If we have company knowledge and haven't injected it yet, add as a system message
    if (company_knowledge && !messages.some(m => m.role === 'system' && m.content && m.content.includes('Company site content:'))) {
      messages.unshift({
        role: 'system',
        content: 'Company site content: ' + company_knowledge
      });
    }

    // Add user message
    messages.push({
      role: "user",
      content: userText
    });

    // If we have preserved reasoning, inject assistant message back in
    if (lastAssistantMessage) {
      messages.splice(messages.length - 1, 0, {
        role: "assistant",
        content: lastAssistantMessage.content,
        reasoning_details: lastAssistantMessage.reasoning_details
      });
      lastAssistantMessage = null;
    }

    try {
      const payload = {
        model: MODEL,
        messages: messages,
        reasoning: { enabled: true }
      };

      const result = await postWithRetries('https://openrouter.ai/api/v1/chat/completions', payload, 4);

      const assistantMessage = result.choices[0].message;

      // Sanitize assistant content and enforce brevity before displaying and preserving
      assistantMessage.content = sanitizeText(assistantMessage.content);
      assistantMessage.content = enforceBrevity(assistantMessage.content, 2, 300);

      // hide typing and show final message
      hideTyping();
      // small reveal delay for animation
      setTimeout(() => addMessage("assistant", assistantMessage.content), 80);

      // Preserve assistant message with reasoning
      lastAssistantMessage = assistantMessage;

    } catch (err) {
      console.error('OpenRouter request error:', err);
      if (err && err.status === 429) {
        hideTyping();
        addMessage("assistant", "⚠️ The model service is rate-limiting requests (429). Will retry shortly.");
      } else {
        hideTyping();
        addMessage("assistant", "⚠️ Error talking to the model.");
      }
      // Rethrow so the queue processor can handle retries/delays
      $("#sendBtn").prop("disabled", false);
      throw err;
    }

    // restore button label
    $btn.html(oldBtnText);
    $("#sendBtn").prop("disabled", false);
}

// Enqueue a user message for sequential processing
function enqueueMessage(userText) {
  requestQueue.push({ text: userText, attempts: 0 });
  processQueue();
}

async function processQueue() {
  if (processingQueue) return;
  processingQueue = true;
  while (requestQueue.length > 0) {
    const item = requestQueue.shift();
    try {
      await sendMessageInternal(item.text);
    } catch (err) {
      // If rate limited, requeue with backoff (up to 5 attempts)
      if (err && err.status === 429 && item.attempts < 5) {
        item.attempts += 1;
        const delayMs = Math.min(30000, 1000 * Math.pow(2, item.attempts));
        addMessage('assistant', `⏳ Rate limited — retrying in ${Math.round(delayMs/1000)}s...`);
        await sleep(delayMs + Math.floor(Math.random() * 500));
        requestQueue.unshift(item);
      } else {
        // Non-retriable or exhausted attempts — show error and continue
        console.error('Dropping message after error:', err);
      }
    }
    // Small delay between requests to avoid bursts
    await sleep(250);
  }
  processingQueue = false;
}

  $("#sendBtn").on("click", () => {
    const text = $("#userInput").val().trim();
    if (!text) return;

    $("#userInput").val("");
    enqueueMessage(text);
  });

  $("#userInput").on("keydown", (e) => {
    if (e.key === "Enter") {
      $("#sendBtn").click();
    }
  });