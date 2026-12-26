import React, { useState, useRef, useEffect } from 'react';

const QUICK_PROMPTS = [
  {
    label: 'Audit US 2x / 6.5x Pricing',
    prompt: 'Audit our US-warehouse skincare inventory and flag any products drifting from the 2x wholesale retail and 6.5x MSRP pricing formula.',
  },
  {
    label: 'Stripe & CJ Balances',
    prompt: 'Check our live Stripe available/pending balances, CJ Dropshipping wallet balance, and the 10 most recent orders.',
  },
  {
    label: 'Check Unread IONOS Inbox',
    prompt: 'Check unread emails in Susan.Coke@SusansBeautyConsulting.com and summarize any urgent customer or Founding 50 inquiries.',
  },
  {
    label: 'Write GEO Authority Article',
    prompt: 'Write a Wiki-voice Google GEO authority article on peptide vs. retinol anti-aging skincare for mature skin and update llms.txt.',
  },
  {
    label: 'Generate Luxury Ad Graphic',
    prompt: 'Generate a 4:5 warm-luxury editorial skincare promotional graphic featuring a golden peptide serum bottle on ivory travertine marble.',
  },
];

export default function TinaAdminPanel({ adminKey = "" }) {
  const [messages, setMessages] = useState([
    {
      role: 'model',
      text: 'Welcome back, Susan & Max. I am Tina, your Admin Operations Co-Pilot. Ask me to audit US inventory, check Stripe/CJ balances, triage IONOS emails, publish Google GEO articles, or render ad graphics and Veo videos.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [preferredModel, setPreferredModel] = useState('gemini-3.5-flash-lite');
  const [thinkingLevel, setThinkingLevel] = useState('minimal');
  const [pendingConfirmations, setPendingConfirmations] = useState([]);
  const bottomRef = useRef(null);

  useEffect(() => {
    if (bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, statusText, pendingConfirmations]);

  async function sendToTina(promptText, confirmedFingerprints = []) {
    const trimmed = String(promptText || "").trim();
    if (!trimmed || loading) return;

    const nextHistory = [...messages, { role: "user", text: trimmed }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    setStatusText('Tina is connecting...');

    try {
      const headers = { "Content-Type": "application/json" };
      if (adminKey) headers["x-admin-key"] = adminKey;

      const resp = await fetch("/api/admin/tina/stream", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: trimmed,
          history: nextHistory.slice(-8),
          preferredModel,
          thinkingLevel,
          confirmedActions: confirmedFingerprints,
        }),
      });

      if (!resp.ok || !resp.body) {
        const fallbackResp = await fetch("/api/admin/tina/chat", {
          method: "POST",
          headers,
          body: JSON.stringify({
            message: trimmed,
            history: nextHistory.slice(-8),
            preferredModel,
            thinkingLevel,
            confirmedActions: confirmedFingerprints,
          }),
        });
        const data = await fallbackResp.json();
        if (!fallbackResp.ok) throw new Error(data.error || "Request failed");
        setMessages((prev) => [
          ...prev,
          { role: "model", text: data.reply || "Done.", meta: data },
        ]);
        setPendingConfirmations(Array.isArray(data.pendingConfirmations) ? data.pendingConfirmations : []);
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        buffer = lines.pop() || "";

        for (const chunk of lines) {
          const line = chunk.trim();
          if (!line.startsWith("data:")) continue;
          let evt = null;
          try {
            evt = JSON.parse(line.slice(5).trim());
          } catch (_) {
            continue;
          }
          if (!evt) continue;
          if (evt.type === "status") setStatusText(evt.text || "Working...");
          if (evt.type === "tool_start") setStatusText("Running " + evt.tool + "...");
          if (evt.type === "error") {
            setMessages((prev) => [...prev, { role: "model", text: "Error: " + evt.error }]);
          }
          if (evt.type === "result") {
            setMessages((prev) => [
              ...prev,
              { role: "model", text: evt.reply || "Done.", meta: evt },
            ]);
            setPendingConfirmations(
              Array.isArray(evt.pendingConfirmations) ? evt.pendingConfirmations : []
            );
          }
        }
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "model", text: "Tina encountered an error: " + (err.message || String(err)) },
      ]);
    } finally {
      setLoading(false);
      setStatusText('');
    }
  }

  function handleApprovePending(item) {
    if (!item || !item.fingerprint) return;
    const fp = item.fingerprint;
    setPendingConfirmations([]);
    sendToTina("Approved. Please execute: " + item.summary, [fp]);
  }

  return (
    <div
      style={{
        background: 'linear-gradient(180deg, #FDFBF7 0%, #F7F1E5 100%)',
        border: '1px solid #E5D5B7',
        borderRadius: 16,
        padding: 20,
        color: '#2C221E',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        maxWidth: 960,
        margin: '0 auto',
        boxShadow: '0 10px 30px rgba(44, 34, 30, 0.06)',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          paddingBottom: 14,
          borderBottom: '1px solid #E8DCC6',
        }}
      >
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#2C221E' }}>
            Tina — Admin Operations Co-Pilot
          </div>
          <div style={{ fontSize: 12, color: '#7A6855' }}>
            Susan's Beauty Consulting • US Inventory, Stripe/CJ, IONOS, GEO & Studio
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select
            value={preferredModel}
            onChange={(e) => setPreferredModel(e.target.value)}
            aria-label="Gemini Model"
            style={{
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid #D6C29F',
              background: '#240B3B',
              fontSize: 12,
            }}
          >
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite</option>
            <option value="gemini-3.6-flash">gemini-3.6-flash</option>
            <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
            <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
          </select>
          <select
            value={thinkingLevel}
            onChange={(e) => setThinkingLevel(e.target.value)}
            aria-label="Thinking Level"
            style={{
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid #D6C29F',
              background: '#240B3B',
              fontSize: 12,
            }}
          >
            <option value="minimal">Thinking: Minimal</option>
            <option value="low">Thinking: Low</option>
            <option value="medium">Thinking: Medium</option>
            <option value="high">Thinking: High</option>
          </select>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '14px 0' }}>
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp.label}
            type="button"
            disabled={loading}
            onClick={() => sendToTina(qp.prompt)}
            style={{
              padding: '6px 12px',
              borderRadius: 999,
              border: '1px solid #D6C29F',
              background: '#FFF9EE',
              color: '#5B452E',
              fontSize: 12,
              fontWeight: 600,
              cursor: loading ? 'not-allowed' : 'pointer',
            }}
          >
            {qp.label}
          </button>
        ))}
      </div>

      <div
        style={{
          background: '#240B3B',
          border: '1px solid #E8DCC6',
          borderRadius: 12,
          padding: 14,
          height: 360,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {messages.map((m, idx) => (
          <div
            key={idx}
            style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
              background: m.role === 'user' ? '#8C6239' : '#F6EFE2',
              color: m.role === 'user' ? '#FFFFFF' : '#2C221E',
              padding: '10px 14px',
              borderRadius: 12,
              maxWidth: '84%',
              fontSize: 14,
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap',
            }}
          >
            {m.text}
            {m.meta && m.meta.modelUsed && (
              <div style={{ fontSize: 11, opacity: 0.7, marginTop: 6 }}>
                Model: {m.meta.modelUsed} • {m.meta.latencyMs}ms
              </div>
            )}
          </div>
        ))}
        {statusText && (
          <div style={{ fontSize: 12, color: '#8C6239', fontStyle: 'italic' }}>
            {statusText}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {pendingConfirmations.length > 0 && (
        <div
          style={{
            marginTop: 12,
            padding: 12,
            borderRadius: 10,
            background: '#FFF4E5',
            border: '1px solid #E0A96D',
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>
            Admin Approval Required
          </div>
          {pendingConfirmations.map((item) => (
            <div
              key={item.fingerprint}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                marginTop: 6,
              }}
            >
              <span style={{ fontSize: 13 }}>{item.summary}</span>
              <button
                type="button"
                onClick={() => handleApprovePending(item)}
                style={{
                  padding: '6px 14px',
                  borderRadius: 8,
                  border: 'none',
                  background: '#8C6239',
                  color: '#FFF',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Approve & Execute
              </button>
            </div>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendToTina(input);
        }}
        style={{ display: 'flex', gap: 8, marginTop: 12 }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Tina to audit inventory, check Stripe/CJ, reply to emails, write GEO guides, or render ads..."
          disabled={loading}
          style={{
            flex: 1,
            padding: '10px 14px',
            borderRadius: 10,
            border: '1px solid #D6C29F',
            background: '#240B3B',
            fontSize: 14,
          }}
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          style={{
            padding: '10px 18px',
            borderRadius: 10,
            border: 'none',
            background: '#8C6239',
            color: '#FFF',
            fontWeight: 600,
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          {loading ? 'Working...' : 'Send'}
        </button>
      </form>
    </div>
  );
}
