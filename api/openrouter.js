export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: '未讀取到 OPENROUTER_API_KEY 環境變數' });
  }

  // 修復開源模型輸出 JSON 時在字串內部直接換行（Bad control character）的問題
  const sanitizeJsonString = (str) => {
    let cleaned = str.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    }

    let result = '';
    let inString = false;
    let escaped = false;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escaped) {
        result += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        result += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        result += ch;
        continue;
      }
      if (inString) {
        if (ch === '\n') { result += '\\n'; continue; }
        if (ch === '\r') { continue; }
        if (ch === '\t') { result += '\\t'; continue; }
        if (ch.charCodeAt(0) < 32) { continue; }
      }
      result += ch;
    }
    return result;
  };

  try {
    const { contents, systemInstruction, generationConfig } = req.body || {};
    const messages = [];

    const sysText = systemInstruction?.parts?.map((p) => p.text).filter(Boolean).join('\n');
    if (sysText) {
      messages.push({ role: 'system', content: sysText });
    }

    const userContentArray = [];
    const parts = contents?.[0]?.parts || [];

    for (const part of parts) {
      if (part.text) {
        userContentArray.push({ type: 'text', text: part.text });
      } else if (part.inlineData) {
        const mime = part.inlineData.mimeType || 'image/jpeg';
        userContentArray.push({
          type: 'image_url',
          image_url: { url: `data:${mime};base64,${part.inlineData.data}` }
        });
      }
    }

    const expectJson = Boolean(generationConfig?.responseSchema || generationConfig?.responseMimeType === 'application/json');
    if (generationConfig?.responseSchema) {
      const schemaHint = `\n\n【輸出格式要求】請直接輸出合法的純淨 JSON 物件（不要加 \`\`\`json 標記，字串內的換行請務必寫成 \\n），並符合此結構：\n${JSON.stringify(generationConfig.responseSchema)}`;
      if (userContentArray.length > 0 && userContentArray[0].type === 'text') {
        userContentArray[0].text += schemaHint;
      } else {
        userContentArray.push({ type: 'text', text: schemaHint });
      }
    }

    messages.push({
      role: 'user',
      content: userContentArray.length === 1 && userContentArray[0].type === 'text'
        ? userContentArray[0].text
        : userContentArray
    });

    const candidateModels = [
      'qwen/qwen2.5-vl-72b-instruct:free',
      'qwen/qwen2.5-vl-32b-instruct:free',
      'meta-llama/llama-4-scout:free',
      'meta-llama/llama-4-maverick:free',
      'mistralai/mistral-small-3.1-24b-instruct:free',
      'openrouter/free'
    ];

    let lastStatus = 429;
    let lastErr = '所有免費通道目前皆在排隊中';
    let replyText = '';

    for (const modelId of candidateModels) {
      const response = await fetch('[https://openrouter.ai/api/v1/chat/completions](https://openrouter.ai/api/v1/chat/completions)', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'HTTP-Referer': req.headers.origin || '[https://chi-writing-bank.vercel.app](https://chi-writing-bank.vercel.app)',
          'X-Title': 'HK Chinese Writing Bank',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: modelId,
          messages,
          temperature: 0.2
        })
      });

      const rawText = await response.text();
      if (!response.ok) {
        lastStatus = response.status;
        try {
          const parsedErr = JSON.parse(rawText);
          lastErr = parsedErr?.error?.message || rawText.slice(0, 150);
        } catch (e) {
          lastErr = rawText.slice(0, 150);
        }
        if ([429, 404, 502, 503].includes(response.status)) {
          continue;
        }
        return res.status(response.status).json({ error: `(${response.status}) ${lastErr}` });
      }

      const data = JSON.parse(rawText);
      let candidateReply = data?.choices?.[0]?.message?.content || '';
      if (!candidateReply.trim()) continue;

      if (expectJson) {
        const sanitized = sanitizeJsonString(candidateReply);
        try {
          JSON.parse(sanitized);
          replyText = sanitized;
          break;
        } catch (e) {
          lastErr = `模型回傳 JSON 格式異常: ${e.message}`;
          continue;
        }
      } else {
        replyText = candidateReply.trim();
        break;
      }
    }

    if (!replyText) {
      return res.status(lastStatus).json({ error: `(${lastStatus}) ${lastErr}` });
    }

    return res.status(200).json({ text: replyText });
  } catch (err) {
    return res.status(500).json({ error: `後端執行錯誤: ${err.message}` });
  }
}
