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

    if (generationConfig?.responseSchema) {
      const schemaHint = `\n\n【輸出格式要求】請直接輸出純淨的 JSON 物件（不要加 \`\`\`json 標記），並符合此結構：\n${JSON.stringify(generationConfig.responseSchema)}`;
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

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer': req.headers.origin || 'https://chi-writing-bank.vercel.app',
        'X-Title': 'HK Chinese Writing Bank',
        'Content-Type': 'application/json'
      },
body: JSON.stringify({
        models: [
          'qwen/qwen2.5-vl-32b-instruct:free',
          'qwen/qwen2.5-vl-72b-instruct:free',
          'meta-llama/llama-4-scout:free',
          'meta-llama/llama-4-maverick:free'
        ],
        messages,
        temperature: 0.3
      })
    });

    const rawText = await response.text();
    if (!response.ok) {
      return res.status(response.status).json({
        error: `OpenRouter 錯誤 (${response.status}): ${rawText.slice(0, 200)}`
      });
    }

    const data = JSON.parse(rawText);
    let replyText = data?.choices?.[0]?.message?.content || '';
    replyText = replyText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();

    if (!replyText) {
      return res.status(502).json({ error: '模型回傳空白內容' });
    }

    return res.status(200).json({ text: replyText });
  } catch (err) {
    return res.status(500).json({ error: `後端執行錯誤: ${err.message}` });
  }
}
