# CST LMS Support Chatbot

Support chatbot for Care Skills Training. A Node.js server serves the chat UI and
a rule-based bot, with an optional **local LangChain RAG** layer that answers from
our own support knowledge base using an open-source LLM running on-machine.

## Architecture

```
Browser ──▶ Node server (:4000)  /api/chat
                │
                ├─ ticket intent ─────────▶ rule-based flow ─▶ Raise-a-Ticket form ─▶ /api/create-ticket (email)
                │
                ├─ try ▶ FastAPI RAG (:8000) /api/langchain
                │          ├─ fastembed (local)  ─▶ Chroma vector store (retrieve)
                │          └─ Ollama (:11434)    ─▶ local LLM writes the answer
                │
                └─ RAG error/timeout ─────▶ rule-based bot (getBotReply)  [safety net]
```

- **Local only.** The knowledge base contains customer PII, so the LLM (Ollama) and
  embeddings (fastembed) run on-machine. No data leaves the box.
- **Fallback.** If the RAG service is slow or down, `/api/chat` falls back to the
  original rule-based bot, so the chat never breaks.

## Components

| File | Purpose |
|------|---------|
| `server.js` | Node HTTP server: chat UI, rule bot, ticket emails, RAG bridge + fallback |
| `langchain_server.py` | FastAPI RAG service (`/api/langchain`, `/health`) |
| `ingest.py` | Build the Chroma index from `knowledge.pdf` or `knowledge.txt` |
| `knowledge.example.txt` | Sanitized sample knowledge base (copy to `knowledge.txt`) |
| `public/index.html` | Chat UI + Raise-a-Ticket form |

## Setup

### 1. Node

```bash
npm install
cp .env.example .env   # fill in Gmail + settings
```

### 2. Python RAG (local LLM)

Requires **Python 3.11** (ML wheels are unreliable on 3.12+/3.14).

```bash
py -3.11 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

### 3. Ollama (local model)

Install Ollama, then pull the model:

```bash
ollama pull llama3.2:3b
```

### 4. Knowledge base

```bash
copy knowledge.example.txt knowledge.txt   # or drop a real knowledge.pdf
python ingest.py                           # builds chroma_db/
```

## Run

```bash
# terminal 1 — RAG service
.venv\Scripts\activate
uvicorn langchain_server:app --host 127.0.0.1 --port 8000

# terminal 2 — Node
node server.js
```

Open http://localhost:4000

## Notes / limits

- No GPU on the dev machine → replies take ~10–25s. Use a GPU host or hosted model for production.
- The RAG prompt is guarded against repeating customer PII from context and against
  fabricating actions (tickets, refunds). Actions are handled by humans via tickets.
- **Never commit** `.env`, `knowledge.txt`, `knowledge.pdf`, or `chroma_db/` — they hold
  secrets or customer PII (all gitignored).
