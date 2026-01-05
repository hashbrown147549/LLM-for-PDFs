import React, { useState, useEffect, useRef } from 'react';
import './App.css';

const API_BASE_URL = 'http://localhost:8000';

function App() {
  const [messages, setMessages] = useState([]);
  const [inputMessage, setInputMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [showUpload, setShowUpload] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const messagesEndRef = useRef(null);

  useEffect(() => {
    fetchDocuments();
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const fetchDocuments = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/documents`);
      const data = await response.json();
      setDocuments(data);
    } catch (error) {
      console.error('Error fetching documents:', error);
    }
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    setUploadProgress('Uploading...');
    
    try {
      const uploadResponse = await fetch(`${API_BASE_URL}/upload`, {
        method: 'POST',
        body: formData,
      });

      if (!uploadResponse.ok) {
        throw new Error('Upload failed');
      }

      setUploadProgress('Rebuilding index...');

      const rebuildResponse = await fetch(`${API_BASE_URL}/rebuild-index`, {
        method: 'POST',
      });

      if (!rebuildResponse.ok) {
        throw new Error('Index rebuild failed');
      }

      setUploadProgress('Success!');
      await fetchDocuments();
      
      setTimeout(() => {
        setUploadProgress('');
        setShowUpload(false);
      }, 2000);
    } catch (error) {
      setUploadProgress(`Error: ${error.message}`);
      setTimeout(() => setUploadProgress(''), 3000);
    }
  };

  const handleDeleteDocument = async (filename) => {
    if (!window.confirm(`Delete ${filename}?`)) return;

    try {
      const response = await fetch(`${API_BASE_URL}/documents/${filename}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        throw new Error('Delete failed');
      }

      await fetchDocuments();
      
      // Rebuild index after deletion
      await fetch(`${API_BASE_URL}/rebuild-index`, {
        method: 'POST',
      });
    } catch (error) {
      alert(`Error deleting document: ${error.message}`);
    }
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!inputMessage.trim() || isLoading) return;

    const userMessage = {
      type: 'user',
      content: inputMessage,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputMessage('');
    setIsLoading(true);

    try {
      const response = await fetch(`${API_BASE_URL}/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: inputMessage,
          k: 3,
        }),
      });

      if (!response.ok) {
        throw new Error('Query failed');
      }

      const data = await response.json();

      const assistantMessage = {
        type: 'assistant',
        content: data.answer,
        sources: data.sources,
        context: data.context,
        timestamp: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (error) {
      const errorMessage = {
        type: 'error',
        content: `Error: ${error.message}`,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRebuildIndex = async () => {
    setUploadProgress('Rebuilding index...');
    try {
      const response = await fetch(`${API_BASE_URL}/rebuild-index`, {
        method: 'POST',
      });

      if (!response.ok) {
        throw new Error('Rebuild failed');
      }

      setUploadProgress('Index rebuilt successfully!');
      setTimeout(() => setUploadProgress(''), 2000);
    } catch (error) {
      setUploadProgress(`Error: ${error.message}`);
      setTimeout(() => setUploadProgress(''), 3000);
    }
  };

  return (
    <div className="app">
      <header className="header">
        <h1>RAG Chat Assistant</h1>
        <div className="header-actions">
          <button onClick={() => setShowUpload(!showUpload)} className="btn-secondary">
            {showUpload ? 'Hide' : 'Manage'} Documents ({documents.length})
          </button>
        </div>
      </header>

      {showUpload && (
        <div className="upload-panel">
          <h3>Document Management</h3>
          
          <div className="upload-section">
            <input
              type="file"
              accept=".md"
              onChange={handleFileUpload}
              id="file-input"
              style={{ display: 'none' }}
            />
            <label htmlFor="file-input" className="btn-primary">
              Upload Markdown File
            </label>
            <button onClick={handleRebuildIndex} className="btn-secondary">
              Rebuild Index
            </button>
            {uploadProgress && <p className="upload-status">{uploadProgress}</p>}
          </div>

          <div className="documents-list">
            <h4>Available Documents:</h4>
            {documents.length === 0 ? (
              <p className="no-docs">No documents uploaded yet</p>
            ) : (
              <ul>
                {documents.map((doc) => (
                  <li key={doc.filename} className="document-item">
                    <span className="doc-name">{doc.filename}</span>
                    <span className="doc-size">
                      {(doc.size / 1024).toFixed(2)} KB
                    </span>
                    <button
                      onClick={() => handleDeleteDocument(doc.filename)}
                      className="btn-delete"
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="chat-container">
        <div className="messages">
          {messages.length === 0 && (
            <div className="welcome-message">
              <h2>Welcome to RAG Chat!</h2>
              <p>Upload some markdown documents and start asking questions.</p>
            </div>
          )}

          {messages.map((message, index) => (
            <div key={index} className={`message ${message.type}`}>
              <div className="message-content">
                <p>{message.content}</p>
                {message.sources && message.sources.length > 0 && (
                  <div className="sources">
                    <strong>Sources:</strong>
                    <ul>
                      {message.sources.map((source, idx) => (
                        <li key={idx}>{source.split('/').pop()}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {message.context && message.context.length > 0 && (
                  <details className="context-details">
                    <summary>View Context ({message.context.length} chunks)</summary>
                    {message.context.map((ctx, idx) => (
                      <div key={idx} className="context-item">
                        <p>{ctx.content}</p>
                        <small>
                          Score: {ctx.score.toFixed(3)} | Source: {ctx.source.split('/').pop()}
                        </small>
                      </div>
                    ))}
                  </details>
                )}
              </div>
              <span className="timestamp">
                {new Date(message.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))}

          {isLoading && (
            <div className="message assistant loading">
              <div className="message-content">
                <p>Thinking...</p>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        <form onSubmit={handleSendMessage} className="input-form">
          <input
            type="text"
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            placeholder="Ask a question about your documents..."
            disabled={isLoading}
            className="message-input"
          />
          <button
            type="submit"
            disabled={isLoading || !inputMessage.trim()}
            className="btn-send"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  );
}

export default App;