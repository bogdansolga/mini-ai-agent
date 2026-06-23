const $ = (s) => document.querySelector(s);
const stream = $("#stream");

function card(cls, label, text) {
  const d = document.createElement("div");
  d.className = `card ${cls}`;
  d.innerHTML = `<div class="label">${label}</div>`;
  const body = document.createElement("div"); body.textContent = text; d.appendChild(body);
  stream.appendChild(d); window.scrollTo(0, document.body.scrollHeight);
  return d;
}

async function preflight() {
  const r = await fetch("/preflight").then((x) => x.json());
  if (r.errors.length) { const b = $("#preflight"); b.classList.remove("hidden"); b.textContent = "Setup issue: " + r.errors.join(" · "); }
  if (r.canned) card("plan", "MODE", "Running in offline rehearsal mode (CANNED=1).");
}
preflight();

let currentId = null;

$("#taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  stream.innerHTML = "";
  const task = $("#task").value.trim(); if (!task) return;
  const { id } = await fetch("/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task }) }).then((x) => x.json());
  currentId = id;
  const es = new EventSource(`/events/${id}`);
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === "phase") card(e.phase, e.phase.toUpperCase(), e.text);
    else if (e.type === "tool") { const t = document.createElement("div"); t.className = "tool"; t.textContent = `▸ ${e.name} ${e.status} — ${e.summary}`; stream.appendChild(t); }
    else if (e.type === "await_approval") {
      const wrap = document.createElement("div"); wrap.className = "approve";
      const ok = document.createElement("button"); ok.textContent = "Approve plan";
      ok.onclick = async () => { wrap.remove(); await fetch(`/approve/${currentId}`, { method: "POST" }); };
      wrap.appendChild(ok); stream.appendChild(wrap);
    } else if (e.type === "done") es.close();
    else if (e.type === "error") { card("result", "ERROR", e.message); es.close(); }
  };
});
