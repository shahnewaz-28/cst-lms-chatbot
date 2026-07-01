"""
LangChain RAG server for the Care Skills Training chatbot.

- Loads the persisted Chroma vector store built by ingest.py
- Embeds queries locally with fastembed (CPU, no GPU)
- Retrieves relevant support-KB chunks
- Answers with an open-source model via the Groq API (fast, cloud LPU)

Node (server.js) POSTs to /api/langchain and falls back to its rule-based
replies if this server errors or times out.

Run:
    .venv\\Scripts\\activate
    uvicorn langchain_server:app --host 127.0.0.1 --port 8000
"""
import os

from dotenv import load_dotenv
from fastapi import FastAPI
from pydantic import BaseModel

from langchain_community.embeddings.fastembed import FastEmbedEmbeddings
from langchain_chroma import Chroma
from langchain_ollama import ChatOllama
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser

load_dotenv()

HERE = os.path.dirname(os.path.abspath(__file__))
CHROMA_DIR = os.path.join(HERE, "chroma_db")
COLLECTION = "support_kb"
EMBED_MODEL = "BAAI/bge-small-en-v1.5"
# Local, open-source LLM via Ollama. Data never leaves the machine.
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2:3b")
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")

if not os.path.exists(CHROMA_DIR):
    raise RuntimeError(
        f"No vector store at {CHROMA_DIR}. Run `python ingest.py` first "
        "(after placing knowledge.pdf or knowledge.txt)."
    )

# ── RAG components (built once at startup) ──────────────────────────────────
embeddings = FastEmbedEmbeddings(model_name=EMBED_MODEL)
vectorstore = Chroma(
    persist_directory=CHROMA_DIR,
    collection_name=COLLECTION,
    embedding_function=embeddings,
)
retriever = vectorstore.as_retriever(search_kwargs={"k": 4})
llm = ChatOllama(
    model=OLLAMA_MODEL,
    base_url=OLLAMA_BASE_URL,
    temperature=0.2,
    num_predict=500,
)

SYSTEM = """You are the support assistant for Care Skills Training, an online \
care-training LMS. Answer the user's question using ONLY the context below, \
taken from our support knowledge base.

Rules:
- Be concise, friendly, and practical. Use short numbered steps when helpful.
- If the context does not contain the answer, say you're not certain and \
suggest raising a support ticket. Do NOT invent policies, prices, or URLs.
- PRIVACY: the context is a log of PAST support cases involving OTHER customers. \
Never repeat any person's name, email address, order number, phone number, or \
password from the context. Use the cases only to learn the correct answer or \
policy, then answer generically for the current user.
- You CANNOT take actions. You cannot create tickets, process refunds, issue \
certificates, cancel subscriptions, or send emails. Never claim you have done \
any of these and never invent a ticket number or confirmation. If the user wants \
to raise a ticket or needs an account change, tell them to click the \
"Raise a Ticket" button.

Context:
{context}"""

prompt = ChatPromptTemplate.from_messages(
    [("system", SYSTEM), ("human", "{question}")]
)
chain = prompt | llm | StrOutputParser()

# ── API ─────────────────────────────────────────────────────────────────────
app = FastAPI(title="Care Skills LangChain RAG")


class Query(BaseModel):
    message: str
    user: dict | None = None


@app.get("/health")
def health():
    return {"status": "ok", "model": OLLAMA_MODEL, "collection": COLLECTION}


@app.post("/api/langchain")
def langchain_answer(q: Query):
    docs = retriever.invoke(q.message)
    context = "\n\n---\n\n".join(d.page_content for d in docs) or "(no context found)"

    question = q.message
    if q.user and q.user.get("name"):
        first = q.user["name"].split(" ")[0]
        question = f"(Customer first name: {first})\n{q.message}"

    reply = chain.invoke({"context": context, "question": question})
    return {"reply": reply, "suggestTicket": False, "source": "langchain", "chunks": len(docs)}
