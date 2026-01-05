from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List, Optional
import os
import shutil
from pathlib import Path
import uvicorn

from langchain_community.document_loaders import TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_core.documents import Document
from langchain_chroma import Chroma
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate
from dotenv import load_dotenv

load_dotenv()

app = FastAPI(title="RAG Chat API")

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configuration
CHROMA_PATH = "chroma"
DATA_PATH = "data"
UPLOAD_PATH = "uploads"

# Create directories if they don't exist
Path(DATA_PATH).mkdir(exist_ok=True)
Path(UPLOAD_PATH).mkdir(exist_ok=True)

# Initialize embedding model
embedding_function = HuggingFaceEmbeddings(model_name="all-MiniLM-L6-v2")

PROMPT_TEMPLATE = """
Answer the question based only on the following context:

{context}

---

Answer the question based on the above context: {question}
"""

# Request/Response models
class QueryRequest(BaseModel):
    question: str
    k: int = 3

class QueryResponse(BaseModel):
    answer: str
    sources: List[str]
    context: List[dict]

class DocumentInfo(BaseModel):
    filename: str
    size: int
    path: str

class StatusResponse(BaseModel):
    message: str
    details: Optional[dict] = None


# Helper functions
def load_documents_from_path(path: str):
    """Load all markdown files from specified path"""
    docs = []
    for file_path in Path(path).glob("*.md"):
        loader = TextLoader(str(file_path), encoding="utf-8")
        file_docs = loader.load()
        for d in file_docs:
            d.metadata["source"] = str(file_path)
        docs.extend(file_docs)
    return docs

def split_documents(documents: List[Document]):
    """Split documents into chunks"""
    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size=1000,
        chunk_overlap=500,
        length_function=len,
        add_start_index=True
    )
    return text_splitter.split_documents(documents)

def create_vector_store(chunks: List[Document]):
    """Create or update vector store"""
    if os.path.exists(CHROMA_PATH):
        shutil.rmtree(CHROMA_PATH)
    
    db = Chroma.from_documents(
        chunks,
        embedding=embedding_function,
        persist_directory=CHROMA_PATH
    )
    return db


# API Endpoints
@app.get("/")
async def root():
    return {"message": "RAG Chat API is running"}

@app.get("/health")
async def health_check():
    return {"status": "healthy"}

@app.post("/upload", response_model=StatusResponse)
async def upload_file(file: UploadFile = File(...)):
    """Upload a markdown file to the data directory"""
    if not file.filename.endswith('.md'):
        raise HTTPException(status_code=400, detail="Only markdown (.md) files are supported")
    
    file_path = Path(DATA_PATH) / file.filename
    
    try:
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        
        return StatusResponse(
            message="File uploaded successfully",
            details={
                "filename": file.filename,
                "path": str(file_path),
                "size": file_path.stat().st_size
            }
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error uploading file: {str(e)}")

@app.post("/rebuild-index", response_model=StatusResponse)
async def rebuild_index():
    """Rebuild the vector database from all documents in data folder"""
    try:
        documents = load_documents_from_path(DATA_PATH)
        
        if not documents:
            raise HTTPException(status_code=400, detail="No documents found in data directory")
        
        chunks = split_documents(documents)
        create_vector_store(chunks)
        
        return StatusResponse(
            message="Index rebuilt successfully",
            details={
                "documents_processed": len(documents),
                "chunks_created": len(chunks)
            }
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error rebuilding index: {str(e)}")

@app.post("/query", response_model=QueryResponse)
async def query_documents(request: QueryRequest):
    """Query the RAG system"""
    try:
        # Check if database exists
        if not os.path.exists(CHROMA_PATH):
            raise HTTPException(
                status_code=400, 
                detail="Vector database not found. Please upload documents and rebuild index first."
            )
        
        # Load database
        db = Chroma(
            persist_directory=CHROMA_PATH,
            embedding_function=embedding_function
        )
        
        # Search for relevant documents
        results = db.similarity_search_with_relevance_scores(request.question, k=request.k)
        
        if not results or results[0][1] < 0.3:
            return QueryResponse(
                answer="I couldn't find relevant information to answer your question. Please try rephrasing or upload more documents.",
                sources=[],
                context=[]
            )
        
        # Prepare context
        context_text = "\n\n---\n\n".join([doc.page_content for doc, _ in results])
        
        # Create prompt
        prompt_template = ChatPromptTemplate.from_template(PROMPT_TEMPLATE)
        prompt = prompt_template.format(context=context_text, question=request.question)
        
        # Get LLM response
        model = ChatOpenAI(
            model="mistralai/devstral-2512:free",
            openai_api_key=os.getenv("OPENAI_API_KEY"),
            base_url=os.getenv("OPENAI_BASE_URL"),
        )
        
        response = model.invoke(prompt)
        
        # Prepare response
        sources = list(set([doc.metadata.get("source", "Unknown") for doc, _ in results]))
        context_items = [
            {
                "content": doc.page_content[:200] + "..." if len(doc.page_content) > 200 else doc.page_content,
                "source": doc.metadata.get("source", "Unknown"),
                "score": float(score)
            }
            for doc, score in results
        ]
        
        return QueryResponse(
            answer=response.content,
            sources=sources,
            context=context_items
        )
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error processing query: {str(e)}")

@app.get("/documents", response_model=List[DocumentInfo])
async def list_documents():
    """List all documents in the data directory"""
    try:
        documents = []
        for file_path in Path(DATA_PATH).glob("*.md"):
            documents.append(DocumentInfo(
                filename=file_path.name,
                size=file_path.stat().st_size,
                path=str(file_path)
            ))
        return documents
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error listing documents: {str(e)}")

@app.delete("/documents/{filename}")
async def delete_document(filename: str):
    """Delete a document from the data directory"""
    file_path = Path(DATA_PATH) / filename
    
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Document not found")
    
    try:
        file_path.unlink()
        return StatusResponse(message=f"Document {filename} deleted successfully")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error deleting document: {str(e)}")


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)