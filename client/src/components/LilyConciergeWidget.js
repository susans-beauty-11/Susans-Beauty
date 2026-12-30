import React, { useState, useRef, useEffect } from 'react';

const STARTER_CHIPS = [
  'Build my AM/PM skincare routine',
  'Can I layer peptides with retinol?',
  'How does the Founding 50 14-day trial work?',
  'Book a 1-on-1 consult with Susan',
];

export default function LilyConciergeWidget({ isPayingCustomer: explicitPaidProp = null }) {
  const isPayingCustomer = (() => {
    if (typeof explicitPaidProp === "boolean") return explicitPaidProp;
    try {
      const token = localStorage.getItem("token");
      if (!token) return false;
      const raw = localStorage.getItem("authUser");
      if (!raw) return false;
      const u = JSON.parse(raw);
      const role = String(u.role || "").toLowerCase();
      const tier = String(u.membershipTier || "basic").toLowerCase();
      return role === "admin" || role === "staff" || Boolean(u.isFoundingMember) || ["essential", "luminary", "radiance", "admin"].includes(tier);
    } catch (_) {
      return false;
    }
  })();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'model',
      text: "Welcome to Susan's Beauty Consulting! I'm Lily, your personal Beauty Concierge. Ask me about our US-warehouse clinical skincare, active ingredient pairings, or Founding 50 memberships.",
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [photoMime, setPhotoMime] = useState('image/jpeg');
  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    if (open && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, messages, loading]);

  async function sendToLily(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed || loading) return;

    const attachedPhoto = photoDataUrl;
    const attachedMime = photoMime;
    const displayLabel = attachedPhoto ? "[Skin Photo Attached] " + trimmed : trimmed;
    const nextHistory = [...messages, { role: "user", text: displayLabel }];
    setMessages(nextHistory);
    setInput('');
    setPhotoDataUrl('');
    setLoading(true);

    try {
      const authToken = localStorage.getItem('token') || '';
      const resp = await fetch("/api/concierge/lily/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: "Bearer " + authToken } : {}) },
        body: JSON.stringify({
          message: trimmed,
          history: nextHistory.slice(-6),
          imageBase64: attachedPhoto ? attachedPhoto.split(",")[1] : null,
          imageMimeType: attachedPhoto ? attachedMime : null,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Unable to reach Lily right now.");
      }
      setMessages((prev) => [
        ...prev,
        { role: "model", text: data.reply || "How else may I assist your skincare ritual?" },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "model", text: err.message || "Please try again in a moment." },
      ]);
    } finally {
      setLoading(false);
    }
  }

  if (!isPayingCustomer) return null;

  return (
    <div style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 9999, fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {open && (
        <div
          style={{
            width: 360,
            maxWidth: 'calc(100vw - 32px)',
            height: 500,
            maxHeight: 'calc(100vh - 100px)',
            background: 'linear-gradient(180deg, #FDFBF7 0%, #F7F0E4 100%)',
            border: '1px solid #DFCCA8',
            borderRadius: 18,
            boxShadow: '0 18px 45px rgba(44, 34, 30, 0.18)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            marginBottom: 12,
          }}
        >
          <div
            style={{
              background: 'linear-gradient(135deg, #8C6239 0%, #A87B4F 100%)',
              color: '#240B3B',
              padding: '14px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Lily • Beauty Concierge</div>
              <div style={{ fontSize: 11, opacity: 0.9 }}>Susan's Beauty Consulting • US Boutique</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Concierge"
              style={{
                background: 'rgba(255,255,255,0.18)',
                border: 'none',
                color: '#FFF',
                borderRadius: 8,
                padding: '4px 9px',
                cursor: 'pointer',
                fontWeight: 700,
              }}
            >
              ✕
            </button>
          </div>

          <div
            style={{
              flex: 1,
              padding: 12,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {messages.map((m, idx) => (
              <div
                key={idx}
                style={{
                  alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                  background: m.role === 'user' ? '#8C6239' : '#240B3B',
                  color: m.role === 'user' ? '#FFFFFF' : '#2C221E',
                  border: m.role === 'user' ? 'none' : '1px solid #EADDC7',
                  padding: '9px 12px',
                  borderRadius: 13,
                  maxWidth: '85%',
                  fontSize: 13,
                  lineHeight: 1.45,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {m.text}
              </div>
            ))}
            {loading && (
              <div style={{ fontSize: 12, color: '#8C6239', fontStyle: 'italic' }}>
                Lily is curating your answer...
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {messages.length <= 2 && (
            <div style={{ padding: '0 12px 8px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => sendToLily(chip)}
                  style={{
                    fontSize: 11,
                    padding: '5px 9px',
                    borderRadius: 999,
                    border: '1px solid #D8C39E',
                    background: '#FFF9EE',
                    color: '#5B452E',
                    cursor: 'pointer',
                  }}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {photoDataUrl && (
            <div style={{ padding: '6px 12px', background: '#FFF6E8', borderTop: '1px solid #E7D9C1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
              <span>📷 Skin photo ready (private, never saved)</span>
              <button type="button" onClick={() => setPhotoDataUrl('')} style={{ border: 'none', background: 'transparent', color: '#8C6239', fontWeight: 700, cursor: 'pointer' }}>Remove</button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files && e.target.files[0];
              if (!file) return;
              setPhotoMime(file.type || 'image/jpeg');
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") setPhotoDataUrl(reader.result);
              };
              reader.readAsDataURL(file);
              e.target.value = '';
            }}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendToLily(input || (photoDataUrl ? "Please review my skin photo and suggest a routine." : ""));
            }}
            style={{
              padding: 10,
              borderTop: '1px solid #E7D9C1',
              background: '#240B3B',
              display: 'flex',
              gap: 6,
            }}
          >
            <button
              type="button"
              onClick={() => fileInputRef.current && fileInputRef.current.click()}
              title="Upload optional skin photo"
              style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid #D8C39E', background: '#FFF9EE', cursor: 'pointer', fontSize: 14 }}
            >
              📷
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Lily about skincare or Founding 50..."
              disabled={loading}
              style={{
                flex: 1,
                padding: '8px 11px',
                borderRadius: 10,
                border: '1px solid #D8C39E',
                fontSize: 13,
              }}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              style={{
                padding: '8px 14px',
                borderRadius: 10,
                border: 'none',
                background: '#8C6239',
                color: '#FFF',
                fontWeight: 600,
                fontSize: 13,
                cursor: loading ? 'not-allowed' : 'pointer',
              }}
            >
              Send
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        style={{
          background: 'linear-gradient(135deg, #8C6239 0%, #B08456 100%)',
          color: '#240B3B',
          border: '1px solid #E5D2B0',
          borderRadius: 999,
          padding: '12px 20px',
          fontWeight: 700,
          fontSize: 14,
          boxShadow: '0 10px 25px rgba(44, 34, 30, 0.22)',
          cursor: 'pointer',
        }}
      >
        {open ? 'Close Lily' : '✨ Ask Lily • Beauty Concierge'}
      </button>
    </div>
  );
}
