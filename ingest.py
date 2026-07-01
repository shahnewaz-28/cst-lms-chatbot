"""
One-time knowledge-base ingest.

Reads knowledge.pdf, splits it, embeds locally with fastembed (CPU, no GPU/torch),
and persists a Chroma vector store to ./chroma_db.

Run ONCE after dropping your PDF at C:\\chatbot\\knowledge.pdf, and again
whenever the PDF changes:

    .venv\\Scripts\\activate
    python ingest.py
"""
import os
import shutil

from langchain_community.document_loaders import PyPDFLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_community.embeddings.fastembed import FastEmbedEmbeddings
from langchain_chroma import Chroma

HERE = os.path.dirname(os.path.abspath(__file__))
PDF_PATH = os.path.join(HERE, "knowledge.pdf")
TXT_PATH = os.path.join(HERE, "knowledge.txt")
CHROMA_DIR = os.path.join(HERE, "chroma_db")
COLLECTION = "support_kb"
EMBED_MODEL = "BAAI/bge-small-en-v1.5"  # small, fast, 384-dim


def load_source():
    """Prefer knowledge.pdf; fall back to knowledge.txt."""
    if os.path.exists(PDF_PATH):
        print(f"Loading {PDF_PATH} ...")
        return PyPDFLoader(PDF_PATH).load()
    if os.path.exists(TXT_PATH):
        print(f"Loading {TXT_PATH} ...")
        return TextLoader(TXT_PATH, encoding="utf-8").load()
    raise SystemExit(
        "No knowledge source found. Provide knowledge.pdf or knowledge.txt "
        f"in {HERE} and re-run."
    )


def main():
    # Fresh index each run so stale chunks don't linger.
    if os.path.exists(CHROMA_DIR):
        print(f"Removing old index at {CHROMA_DIR} ...")
        shutil.rmtree(CHROMA_DIR)

    docs = load_source()
    print(f"  {len(docs)} document section(s)")

    splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=150)
    chunks = splitter.split_documents(docs)
    print(f"  {len(chunks)} chunk(s)")

    print("Embedding with fastembed (first run downloads ~90MB model) ...")
    emb = FastEmbedEmbeddings(model_name=EMBED_MODEL)

    Chroma.from_documents(
        documents=chunks,
        embedding=emb,
        persist_directory=CHROMA_DIR,
        collection_name=COLLECTION,
    )
    print(f"Done. Vector store persisted to {CHROMA_DIR}")


if __name__ == "__main__":
    main()
