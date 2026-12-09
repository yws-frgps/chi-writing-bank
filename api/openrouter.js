export default async function handler(req, res) {
  // 允許跨域預檢請求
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
    return res.status(500).json({ error: '伺服器未設定 OPENROUTER_API_KEY 環境變數' });
  }

  try {
    const { contents, systemInstruction, generationConfig } = req.body || {};

    // 組合 OpenRouter 的 messages 格式
    const messages = [];

    // 若有系統指令，加入 system 角色
    const sysText = systemInstruction?.parts?.map((p) => p.text).filter(Boolean).join('\n');
    if (sysText) {
      messages.push({ role: 'system', content: sysText });
    }

    // 轉換使用者內容（支援純文字與圖片 inlineData 視覺輸入）
    const userContentArray = [];
    const parts = contents?.[0]?.parts || [];

    for (const part of parts) {
      if (part.text) {
        userContentArray.push({
          type: 'text',
          text: part.text
        });
      } else if (part.inlineData) {
        const mime = part.inlineData.mimeType || 'image/jpeg';
        const b64 = part.inlineData.data;
        userContentArray.push({
          type: 'image_url',
          image_url: {
            url: `data:${mime};base64,${b64}`
          }
        });
      }
    }

    // 若需要 JSON 輸出，在提示詞末段明確附上欄位結構要求，確保開源模型穩定輸出合法 JSON
    if (generationConfig?.responseSchema) {
      const schemaHint = `\n\n【輸出格式強制要求】\n請直接輸出純淨的 JSON 物件（不要加上 \`\`\`json 標記或任何額外說明文字），並嚴格符合以下 JSON Schema 結構：\n${JSON.stringify(generationConfig.responseSchema)}`;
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
        'HTTP-Referer': req.headers.origin || 'https://sites.google.com',
        'X-Title': 'HK Primary Chinese Writing Bank',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'google/gemma-4-26b-a4b-it:free',
        messages,
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const errDetail = await response.text();
      console.error('OpenRouter API 錯誤:', response.status, errDetail);
      return res.status(response.status).json({
        error: `OpenRouter 回應錯誤 (${response.status})`,
        detail: errDetail
      });
    }

    const data = await response.json();
    let replyText = data?.choices?.[0]?.message?.content || '';

    // 清理模型可能附帶的 Markdown 程式碼區塊標記 (```json ... ```)
    replyText = replyText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    if (!replyText) {
      return res.status(502).json({ error: '模型未回傳任何文字內容' });
    }

    return res.status(200).json({ text: replyText });
  } catch (err) {
    console.error('後端處理例外:', err);
    return res.status(500).json({ error: err.message || '伺服器內部錯誤' });
  }
}
