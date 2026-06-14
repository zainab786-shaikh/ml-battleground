# Local AI Competition Platform

This is a multi-agent AI Competition Platform built with React, TypeScript, TailwindCSS, FastAPI, and local LLMs managed by Ollama. The platform simulates a battleground where two AI contestants generate competing entries and a third AI agent acts as a judge to grade their work and select a winner.

## Architecture & System Overview

- **CompetitionManager:** Orchestrates the workspace flow. Triggers contestant models concurrently, formats stances based on the chosen challenge type, and forwards submissions to the Judge.
- **ContestantAgent:** Generates submissions. Uses local contestant models with custom system prompts mapping to the chosen competition type.
- **JudgeAgent:** Evaluates contestant submissions across Relevance, Creativity, Clarity, Persuasiveness, and Overall Quality. Returns structured JSON containing numerical grades, qualitative strengths/weaknesses, and winner explanations.
- **OllamaClient:** Interfaces with local Ollama API server. Includes logic to query, status, and pull models dynamically via stream.

---

## Folder Structure

```
/Users/zainab/projects/ai-competition/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py            # FastAPI endpoints, streaming model downloads, CORS
│   │   ├── config.py          # Config loader/saver
│   │   ├── agents.py          # Agent logic (ContestantAgent, JudgeAgent, CompetitionManager)
│   │   └── ollama_client.py   # Ollama API client wrapper
│   ├── config.json            # Model parameters (configurable from UI)
│   └── requirements.txt       # Python dependencies
├── frontend/
│   ├── src/
│   │   ├── App.tsx            # Main battleground dashboard interface
│   │   ├── index.css          # Global styles & cyberpunk theme overrides
│   │   └── main.tsx
│   ├── package.json
│   ├── vite.config.ts         # Vite configuration with Tailwind CSS v4 support
│   └── tsconfig.json
└── README.md
```

---

## Setup & Running Guide

### Prerequisites
Make sure you have [Ollama](https://ollama.com) installed and active on your system.

### Step 1: Start Ollama Server
In your terminal, run:
```bash
ollama serve
```

### Step 2: Set Up & Launch the Backend
Open a new terminal window:
1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install Python dependencies:
   ```bash
   pip install -r requirements.txt
   ```
3. Start the FastAPI development server:
   ```bash
   uvicorn app.main:app --reload
   ```
   *The backend will start running on `http://localhost:8000`.*

### Step 3: Set Up & Launch the Frontend
Open a new terminal window:
1. Navigate to the frontend directory:
   ```bash
   cd frontend
   ```
2. Install Node dependencies:
   ```bash
   npm install
   ```
3. Start the Vite development server:
   ```bash
   npm run dev
   ```
   *Open the URL output in your terminal (usually `http://localhost:5173`) to view the application.*

---

## Model Configuration & Management
The default models are configured in `backend/config.json`:
- **Contestant A:** `qwen2.5:7b`
- **Contestant B:** `mistral:7b`
- **Judge Agent:** `deepseek-r1:8b`

If you do not have these models installed, you can pull them directly from the **Local Model Roster** card in the frontend UI, or run the following commands in your terminal:
```bash
ollama pull qwen2.5:7b
ollama pull mistral:7b
ollama pull deepseek-r1:8b
```
To use lighter models (e.g. `llama3.2:3b`, `gemma2:2b`, etc.), open the **Settings** drawer in the frontend UI, edit the model fields, and save.
