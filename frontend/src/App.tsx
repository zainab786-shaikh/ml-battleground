import React, { useState, useEffect, useRef } from 'react';
import { 
  Play, Settings as SettingsIcon, Shield, Trophy, Cpu, 
  Terminal, Sparkles, CheckCircle2, AlertTriangle, RefreshCw, Download, Layers, Mic, MicOff, Trash2, ArrowRight, ArrowLeft, Plus
} from 'lucide-react';

interface ModelSettings {
  refiner: string;
  judge_reasoning: string;
  judge_analytical: string;
}

interface SettingsData {
  settings: {
    models: ModelSettings;
    ollama_url: string;
  };
  local_models: string[];
}

interface JudgeScore {
  rubric_scores: {
    [criterion: string]: number;
  };
  overall: number;
  strengths: string;
  weaknesses: string;
}

interface JudgeResult {
  contestants: {
    [name: string]: JudgeScore;
  };
  winner: string;
  extraordinary_quality: string;
  reasoning: string;
}

interface ConsensusResult {
  contestants: {
    [name: string]: {
      rubric_scores: {
        [criterion: string]: number;
      };
      overall: number;
    };
  };
  winner: string;
  verdict_type: string;
  reasoning: string;
  extraordinary_quality: string;
}

interface CompetitionResult {
  contestants: {
    name: string;
    raw_text: string;
    clean_text: string;
  }[];
  judge_reasoning_result: JudgeResult;
  judge_analytical_result: JudgeResult;
  consensus_result: ConsensusResult;
}

interface Contestant {
  id: string;
  name: string;
  raw_text: string;
}

const DEFAULT_RUBRICS: Record<string, string[]> = {
  debate: ["Logical Coherence", "Evidentiary Strength", "Stance Consistency"],
  speech: ["Rhetorical Flow", "Clarity & Articulation", "Vocabulary Quality"],
  story: ["Narrative Structure", "Character & Setting", "Creative Plot"],
  startup: ["Problem-Solution Fit", "Market Scalability", "Persuasive Pitch"]
};

function App() {
  // Wizard Steps: 1 = Setup, 2 = Speaking, 3 = Results
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Config state
  const [topic, setTopic] = useState('Should AI replace teachers?');
  const [compType, setCompType] = useState('debate');
  const [rubric, setRubric] = useState<string[]>(DEFAULT_RUBRICS.debate);
  
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [customUrl, setCustomUrl] = useState('http://localhost:11434');
  
  // Model settings inputs
  const [modelRefiner, setModelRefiner] = useState('');
  const [modelJudgeReasoning, setModelJudgeReasoning] = useState('');
  const [modelJudgeAnalytical, setModelJudgeAnalytical] = useState('');
  const [activePreset, setActivePreset] = useState<string>('custom');

  // Dynamic Contestants state
  const [contestants, setContestants] = useState<Contestant[]>([
    { id: '1', name: 'Contestant 1', raw_text: '' },
    { id: '2', name: 'Contestant 2', raw_text: '' }
  ]);
  const [activeContestantId, setActiveContestantId] = useState<string>('1');

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const recognitionRef = useRef<any>(null);

  // Execution state
  const [isRunning, setIsRunning] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [result, setResult] = useState<CompetitionResult | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);

  // Active judge view tab: 'consensus' | 'judge_reasoning' | 'judge_analytical'
  const [activeJudgeTab, setActiveJudgeTab] = useState<'consensus' | 'judge_reasoning' | 'judge_analytical'>('consensus');

  // Pulling state
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [pullProgress, setPullProgress] = useState<string>('');

  const API_BASE = 'http://localhost:8000';

  useEffect(() => {
    fetchSettings();
  }, []);

  // Update default rubrics when competition type changes
  useEffect(() => {
    setRubric(DEFAULT_RUBRICS[compType] || []);
  }, [compType]);

  const fetchSettings = async () => {
    try {
      const res = await fetch(`${API_BASE}/settings`);
      if (res.ok) {
        const data: SettingsData = await res.json();
        setSettings(data);
        setCustomUrl(data.settings.ollama_url);
        setModelRefiner(data.settings.models.refiner);
        setModelJudgeReasoning(data.settings.models.judge_reasoning);
        setModelJudgeAnalytical(data.settings.models.judge_analytical);
        setBackendError(null);
      } else {
        setBackendError("Could not retrieve backend settings.");
      }
    } catch (err) {
      setBackendError("Could not connect to FastAPI backend (localhost:8000). Make sure the server is running.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_BASE}/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refiner: modelRefiner,
          judge_reasoning: modelJudgeReasoning,
          judge_analytical: modelJudgeAnalytical,
          ollama_url: customUrl
        })
      });
      if (res.ok) {
        setIsSettingsOpen(false);
        fetchSettings();
      } else {
        alert("Failed to save settings.");
      }
    } catch (err) {
      alert("Error saving settings.");
    }
  };

  const applyPreset = (presetName: string) => {
    setActivePreset(presetName);
    if (presetName === 'cloud') {
      setModelRefiner('qwen2.5:0.5b');
      setModelJudgeReasoning('deepseek-r1:1.5b');
      setModelJudgeAnalytical('qwen2.5:1.5b');
    } else if (presetName === 'balanced') {
      setModelRefiner('qwen2.5:3b');
      setModelJudgeReasoning('deepseek-r1:8b');
      setModelJudgeAnalytical('qwen2.5:7b');
    }
  };

  const startSpeechRecognition = (id: string) => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("Speech recognition is not supported in this browser. Please use Chrome, Safari, or Edge, or type manually.");
      return;
    }

    const rec = new SpeechRecognition();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (event: any) => {
      let resultText = '';
      for (let i = 0; i < event.results.length; ++i) {
        resultText += event.results[i][0].transcript + ' ';
      }
      setContestants(prev => prev.map(c => c.id === id ? { ...c, raw_text: resultText } : c));
    };

    rec.onerror = (err: any) => {
      console.error("Speech Recognition Error:", err);
    };

    recognitionRef.current = rec;
    rec.start();
    setIsRecording(true);
  };

  const stopSpeechRecognition = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      setIsRecording(false);
    }
  };

  const changeStep = (newStep: number) => {
    stopSpeechRecognition();
    if (newStep === 2 && contestants.length > 0) {
      setActiveContestantId(contestants[0].id);
    }
    setCurrentStep(newStep);
  };

  const handlePullModel = async (modelName: string) => {
    if (!modelName) return;
    setPullingModel(modelName);
    setPullProgress('Starting pull request...');
    try {
      const response = await fetch(`${API_BASE}/models/pull?model_name=${encodeURIComponent(modelName)}`, {
        method: 'POST'
      });
      if (!response.body) {
        setPullProgress('Streaming unsupported by browser.');
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value);
        const lines = chunk.split('\n');
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);
            if (data.status === 'success') {
              setPullProgress('Model download completed!');
            } else if (data.completed && data.total) {
              const percent = ((data.completed / data.total) * 100).toFixed(1);
              setPullProgress(`Downloading: ${percent}% (${(data.completed / 1e9).toFixed(2)} GB / ${(data.total / 1e9).toFixed(2)} GB)`);
            } else if (data.status) {
              setPullProgress(`Status: ${data.status}`);
            }
          } catch (e) {
            // Noise from chunk splitting
          }
        }
      }
      fetchSettings();
    } catch (err) {
      setPullProgress(`Error: ${err}`);
    } finally {
      setTimeout(() => setPullingModel(null), 3000);
    }
  };

  const handleStartCompetition = async () => {
    const missingInputs = contestants.filter(c => !c.raw_text.trim());
    if (missingInputs.length > 0) {
      alert(`Please record speech inputs for all contestants. Missing: ${missingInputs.map(c => c.name).join(', ')}`);
      return;
    }

    if (rubric.filter(crit => crit.trim()).length === 0) {
      alert("Please define at least one rubric criterion for grading.");
      return;
    }

    setIsRunning(true);
    setResult(null);
    setBackendError(null);
    changeStep(3);
    setStatusText('Running transcription refiner to clean grammatical speech stutters...');
    
    try {
      const res = await fetch(`${API_BASE}/competition/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic,
          competition_type: compType,
          contestants: contestants.map(c => ({ name: c.name, raw_text: c.raw_text })),
          rubric: rubric.filter(crit => crit.trim())
        })
      });
      
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.detail || 'Debate evaluation failed.');
      }
      
      setStatusText('Reasoning & Analytical judges are discussing findings...');
      const data: CompetitionResult = await res.json();
      setResult(data);
      setActiveJudgeTab('consensus');
    } catch (err: any) {
      setBackendError(err.message || 'An unexpected error occurred during the debate resolution.');
      changeStep(2); // bounce back to step 2 on failure
    } finally {
      setIsRunning(false);
    }
  };

  const isInstalled = (modelName: string) => {
    if (!settings || !settings.local_models) return false;
    const name = modelName.includes(':') ? modelName : `${modelName}:latest`;
    return settings.local_models.some(
      m => m === name || m.split(':')[0] === modelName
    );
  };

  const getStancePrompt = (cIndex: number) => {
    if (compType === 'debate') {
      return cIndex === 0 ? "Argue in favor / PRO stance" : cIndex === 1 ? "Argue against / CON stance" : "Alternative stance";
    }
    if (compType === 'speech') {
      return cIndex === 0 ? "Keynote Style Speech" : cIndex === 1 ? "Story-driven Speech" : "Spoken Word Style";
    }
    if (compType === 'story') {
      return cIndex === 0 ? "Character-focused Story" : cIndex === 1 ? "Plot-driven Story" : "Setting-focused Narrative";
    }
    return cIndex === 0 ? "Technical/Analytical Pitch" : cIndex === 1 ? "Sales-focused Pitch" : "Investor-focused Pitch";
  };

  const activeContestant = contestants.find(c => c.id === activeContestantId) || contestants[0];
  const activeContestantIndex = contestants.findIndex(c => c.id === activeContestantId);

  const addContestant = () => {
    const nextNum = contestants.length + 1;
    const newContestant = {
      id: Date.now().toString(),
      name: `Contestant ${nextNum}`,
      raw_text: ''
    };
    setContestants([...contestants, newContestant]);
    setActiveContestantId(newContestant.id);
  };

  const removeContestant = (id: string) => {
    if (contestants.length <= 2) {
      alert("You need at least 2 contestants to run a competition.");
      return;
    }
    const filtered = contestants.filter(c => c.id !== id);
    setContestants(filtered);
    if (activeContestantId === id) {
      setActiveContestantId(filtered[0].id);
    }
  };

  const updateContestantName = (id: string, newName: string) => {
    setContestants(prev => prev.map(c => c.id === id ? { ...c, name: newName } : c));
  };

  const updateContestantRawText = (id: string, text: string) => {
    setContestants(prev => prev.map(c => c.id === id ? { ...c, raw_text: text } : c));
  };

  // Rubric Handlers
  const addRubricCriterion = () => {
    setRubric([...rubric, "New Criterion"]);
  };

  const removeRubricCriterion = (idx: number) => {
    if (rubric.length <= 1) {
      alert("You must define at least one criterion.");
      return;
    }
    setRubric(rubric.filter((_, i) => i !== idx));
  };

  const updateRubricCriterion = (idx: number, newVal: string) => {
    setRubric(rubric.map((val, i) => i === idx ? newVal : val));
  };

  return (
    <div className="min-h-screen bg-[#0b0914] text-gray-100 scanline relative overflow-hidden flex flex-col">
      {/* Background glow animations */}
      <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-purple-900/10 blur-[120px] animate-pulse-slow"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] rounded-full bg-blue-900/10 blur-[120px] animate-pulse-slow"></div>

      {/* Header */}
      <header className="border-b border-purple-500/20 bg-black/40 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-6 py-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-gradient-to-tr from-purple-600 to-blue-600 rounded-lg shadow-[0_0_15px_rgba(168,85,247,0.5)]">
              <Cpu className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-wider text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-blue-400 m-0">
                AI ARENA WIZARD
              </h1>
              <p className="text-xs text-purple-400/70 font-mono uppercase tracking-widest font-bold">Guided Vocal Battle & Rubrics</p>
            </div>
          </div>
          
          <div className="flex items-center gap-4">
            <button 
              onClick={fetchSettings}
              className="p-2 text-gray-400 hover:text-white transition-colors"
              title="Refresh Connection"
            >
              <RefreshCw className="w-5 h-5" />
            </button>
            <button 
              onClick={() => setIsSettingsOpen(!isSettingsOpen)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-purple-500/30 hover:border-purple-400 bg-purple-950/20 text-purple-300 transition-all font-mono text-sm hover:glow-purple"
            >
              <SettingsIcon className="w-4 h-4" />
              Settings
            </button>
          </div>
        </div>
      </header>

      {/* Wizard Step Progress Bar */}
      <div className="max-w-4xl w-full mx-auto px-6 pt-8">
        <div className="flex justify-between items-center font-mono text-xs text-gray-500 bg-black/30 border border-purple-500/10 rounded-xl p-4">
          {[
            { step: 1, label: "Setup Arena & Rubrics" },
            { step: 2, label: "Contestants Speaking" },
            { step: 3, label: "Collaborative Judging" }
          ].map((item) => (
            <div key={item.step} className="flex items-center gap-2">
              <div className={`w-6 h-6 rounded-full flex items-center justify-center font-bold transition-all ${
                currentStep === item.step 
                  ? 'bg-purple-600 text-white shadow-[0_0_10px_rgba(168,85,247,0.6)]' 
                  : currentStep > item.step 
                  ? 'bg-emerald-600 text-white' 
                  : 'bg-black/60 border border-gray-700 text-gray-400'
              }`}>
                {item.step}
              </div>
              <span className={currentStep === item.step ? 'text-purple-300 font-bold' : 'hidden md:inline'}>{item.label}</span>
              {item.step < 3 && <div className="hidden md:block w-8 h-[2px] bg-purple-500/10 mx-2"></div>}
            </div>
          ))}
        </div>
      </div>

      {/* Main Grid */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 relative z-10">
        
        {/* Left column: Model Roster */}
        <div className="lg:col-span-4 flex flex-col gap-6">
          {/* Settings overrides */}
          {isSettingsOpen && (
            <div className="bg-[#120f24] border-2 border-purple-500/50 rounded-xl p-5 shadow-[0_0_25px_rgba(168,85,247,0.2)]">
              <div className="flex justify-between items-center mb-4 border-b border-purple-500/20 pb-2">
                <h3 className="font-mono text-purple-400 font-bold flex items-center gap-2">
                  <SettingsIcon className="w-4 h-4" /> Configure Arena Models
                </h3>
              </div>
              <div className="mb-4">
                <label className="block text-[11px] font-mono text-gray-400 mb-1.5 uppercase">Model Presets</label>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => applyPreset('cloud')}
                    className={`py-1 text-xs font-mono rounded border ${activePreset === 'cloud' ? 'bg-purple-600 border-purple-400 text-white font-bold' : 'bg-black/40 border-gray-700 text-gray-400 hover:text-white'}`}
                  >
                    Cloud Fast
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('balanced')}
                    className={`py-1 text-xs font-mono rounded border ${activePreset === 'balanced' ? 'bg-purple-600 border-purple-400 text-white font-bold' : 'bg-black/40 border-gray-700 text-gray-400 hover:text-white'}`}
                  >
                    Balanced
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePreset('custom')}
                    className={`py-1 text-xs font-mono rounded border ${activePreset === 'custom' ? 'bg-purple-600 border-purple-400 text-white font-bold' : 'bg-black/40 border-gray-700 text-gray-400 hover:text-white'}`}
                  >
                    Custom
                  </button>
                </div>
              </div>
              <form onSubmit={handleSaveSettings} className="space-y-4 font-mono text-sm">
                <div>
                  <label className="block text-gray-400 mb-1">Ollama API URL</label>
                  <input 
                    type="text" 
                    value={customUrl} 
                    onChange={e => setCustomUrl(e.target.value)} 
                    className="w-full bg-black/60 border border-purple-500/30 rounded px-3 py-1.5 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="block text-gray-400 mb-1">Refiner Model</label>
                  <input 
                    type="text" 
                    value={modelRefiner} 
                    onChange={e => { setModelRefiner(e.target.value); setActivePreset('custom'); }} 
                    className="w-full bg-black/60 border border-purple-500/30 rounded px-3 py-1.5 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="block text-gray-400 mb-1">Reasoning Judge Model</label>
                  <input 
                    type="text" 
                    value={modelJudgeReasoning} 
                    onChange={e => { setModelJudgeReasoning(e.target.value); setActivePreset('custom'); }} 
                    className="w-full bg-black/60 border border-purple-500/30 rounded px-3 py-1.5 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="block text-gray-400 mb-1">Analytical Judge Model</label>
                  <input 
                    type="text" 
                    value={modelJudgeAnalytical} 
                    onChange={e => { setModelJudgeAnalytical(e.target.value); setActivePreset('custom'); }} 
                    className="w-full bg-black/60 border border-purple-500/30 rounded px-3 py-1.5 text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div className="flex gap-2 pt-2">
                  <button type="submit" className="flex-1 bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white rounded py-2 font-bold transition-all">
                    Apply Changes
                  </button>
                  <button type="button" onClick={() => setIsSettingsOpen(false)} className="px-4 border border-gray-600 hover:border-gray-500 text-gray-300 rounded py-2 transition-all">
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Local Model Status */}
          <div className="bg-[#120f24]/80 border border-purple-500/20 rounded-xl p-6 backdrop-blur-md shadow-xl flex flex-col gap-4">
            <h2 className="text-lg font-bold text-white flex items-center gap-2 border-b border-purple-500/10 pb-3 font-mono">
              <Terminal className="w-5 h-5 text-blue-400" /> LOCAL MODEL ROSTER
            </h2>
            
            {settings ? (
              <div className="space-y-3 font-mono text-xs">
                {[
                  { label: "Speech Refiner", model: settings.settings.models.refiner, color: "border-purple-500/30 text-purple-300" },
                  { label: "Reasoning Judge", model: settings.settings.models.judge_reasoning, color: "border-green-500/30 text-green-300" },
                  { label: "Analytical Judge", model: settings.settings.models.judge_analytical, color: "border-emerald-500/30 text-emerald-300" }
                ].map((item, idx) => {
                  const installed = isInstalled(item.model);
                  const isPullingThis = pullingModel === item.model;
                  return (
                    <div key={idx} className={`p-3 rounded-lg border ${item.color} bg-black/40 flex flex-col gap-2`}>
                      <div className="flex justify-between items-center">
                        <span className="font-bold uppercase tracking-wider">{item.label}</span>
                        {installed ? (
                          <span className="text-emerald-400 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Installed</span>
                        ) : (
                          <span className="text-amber-400 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Missing</span>
                        )}
                      </div>
                      <div className="flex items-center justify-between font-bold text-white bg-black/60 rounded px-2.5 py-1 text-xs break-all">
                        {item.model}
                        {!installed && !isPullingThis && (
                          <button 
                            onClick={() => handlePullModel(item.model)}
                            className="ml-2 text-purple-400 hover:text-purple-300 p-1 flex items-center gap-1 hover:bg-purple-950/50 rounded transition-colors"
                            title="Download Model"
                          >
                            <Download className="w-3.5 h-3.5" /> Pull
                          </button>
                        )}
                      </div>
                      {isPullingThis && (
                        <div className="text-[10px] text-purple-400 mt-1 animate-pulse font-mono">
                          {pullProgress}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-gray-500 font-mono">Loading model configurations...</p>
            )}
          </div>
        </div>

        {/* Right column: Wizard Step Panels */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          
          {backendError && (
            <div className="bg-red-950/30 border border-red-500/40 rounded-xl p-4 flex gap-3 text-sm text-red-200">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
              <div>
                <span className="font-bold">System Status Warning:</span> {backendError}
              </div>
            </div>
          )}

          {/* STEP 1: SETUP PANEL */}
          {currentStep === 1 && (
            <div className="bg-[#120f24]/80 border border-purple-500/20 rounded-xl p-8 backdrop-blur-md shadow-2xl flex flex-col gap-6 font-mono">
              <h2 className="text-xl font-bold text-white flex items-center gap-2 border-b border-purple-500/10 pb-4">
                <Sparkles className="w-6 h-6 text-purple-400" /> STEP 1: DEFINE CHALLENGE & RUBRIC
              </h2>
              
              <div className="space-y-4 text-sm">
                <div>
                  <label className="block text-xs font-mono text-purple-400/85 uppercase tracking-widest mb-1.5 font-bold">Competition Type</label>
                  <select 
                    value={compType} 
                    onChange={e => setCompType(e.target.value)}
                    className="w-full bg-black/60 border border-purple-500/30 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:border-purple-500 focus:glow-purple transition-all font-mono"
                  >
                    <option value="debate">Debate Stances</option>
                    <option value="speech">Speech Competition</option>
                    <option value="story">Story Writing</option>
                    <option value="startup">Startup Pitch</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-mono text-purple-400/85 uppercase tracking-widest mb-1.5 font-bold">Challenge Topic</label>
                  <textarea 
                    value={topic} 
                    onChange={e => setTopic(e.target.value)}
                    rows={3}
                    placeholder="Enter a prompt or topic for the contestants..."
                    className="w-full bg-black/60 border border-purple-500/30 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-purple-500 focus:glow-purple transition-all placeholder:text-gray-600 text-sm leading-relaxed"
                  />
                </div>

                {/* Rubric Criteria Editor */}
                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-xs font-mono text-purple-400/85 uppercase tracking-widest font-bold">Grading Rubric Criteria</label>
                    <button 
                      onClick={addRubricCriterion}
                      className="flex items-center gap-1 text-[11px] font-mono text-purple-400 hover:text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 px-2.5 py-1 rounded transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Criterion
                    </button>
                  </div>
                  <div className="space-y-2 max-h-[160px] overflow-y-auto pr-1">
                    {rubric.map((criterion, idx) => (
                      <div key={idx} className="flex gap-2 items-center bg-black/40 border border-purple-500/10 p-2 rounded-lg">
                        <input
                          type="text"
                          value={criterion}
                          onChange={(e) => updateRubricCriterion(idx, e.target.value)}
                          className="flex-1 bg-black/60 border border-purple-500/25 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500 font-mono"
                          placeholder="e.g. Logical Coherence"
                        />
                        <button
                          onClick={() => removeRubricCriterion(idx)}
                          className="p-1.5 bg-black/40 border border-gray-600/30 rounded hover:border-red-500/50 hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Contestants list */}
                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-xs font-mono text-purple-400/85 uppercase tracking-widest font-bold">Contestants List</label>
                    <button 
                      onClick={addContestant}
                      className="flex items-center gap-1 text-[11px] font-mono text-purple-400 hover:text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 px-2.5 py-1 rounded transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Contestant
                    </button>
                  </div>
                  
                  <div className="space-y-2 max-h-[150px] overflow-y-auto pr-1">
                    {contestants.map((c, i) => (
                      <div key={c.id} className="flex gap-2 items-center bg-black/40 border border-purple-500/10 p-2 rounded-lg">
                        <span className="font-mono text-xs text-gray-500 w-5 text-center">#{i+1}</span>
                        <input
                          type="text"
                          value={c.name}
                          onChange={(e) => updateContestantName(c.id, e.target.value)}
                          className="flex-1 bg-black/60 border border-purple-500/20 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500 font-mono"
                          placeholder={`Contestant ${i+1} Name`}
                        />
                        <button
                          onClick={() => removeContestant(c.id)}
                          disabled={contestants.length <= 2}
                          className="p-1.5 bg-black/40 border border-gray-600/30 rounded hover:border-red-500/50 hover:text-red-400 disabled:opacity-40 disabled:hover:border-gray-600/30 disabled:hover:text-gray-500 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-4">
                <button 
                  onClick={() => changeStep(2)}
                  className="bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white font-mono font-bold py-3 px-6 rounded-lg flex items-center gap-2 shadow-lg transition-all hover:scale-[1.01]"
                >
                  Proceed to Speaking Phase <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: CONTESTANTS SPEAKING */}
          {currentStep === 2 && (
            <div className="bg-[#120f24]/80 border border-purple-500/30 rounded-xl p-8 backdrop-blur-md shadow-2xl flex flex-col gap-6">
              <div className="flex justify-between items-center border-b border-purple-500/10 pb-4">
                <h2 className="text-xl font-bold text-white flex items-center gap-2 font-mono">
                  <Mic className="w-6 h-6 text-purple-400" /> STEP 2: SPEAKING INPUTS
                </h2>
                <span className="text-xs font-mono bg-purple-500/10 border border-purple-500/30 text-purple-400 px-3 py-1 rounded">
                  {getStancePrompt(activeContestantIndex)}
                </span>
              </div>

              <div className="flex gap-2 overflow-x-auto pb-2 border-b border-purple-500/10">
                {contestants.map((c) => {
                  const hasContent = c.raw_text.trim().length > 0;
                  const isActive = c.id === activeContestantId;
                  return (
                    <button
                      key={c.id}
                      onClick={() => {
                        stopSpeechRecognition();
                        setActiveContestantId(c.id);
                      }}
                      className={`px-4 py-2 rounded-lg font-mono text-xs border whitespace-nowrap transition-all flex items-center gap-1.5 ${
                        isActive 
                          ? 'bg-purple-600/20 border-purple-500 text-purple-300 font-extrabold shadow-[0_0_10px_rgba(168,85,247,0.3)]'
                          : 'bg-black/30 border-purple-500/10 text-gray-400 hover:text-white'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${hasContent ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]' : 'bg-gray-600'}`}></span>
                      {c.name}
                    </button>
                  );
                })}
              </div>

              <div className="bg-black/20 p-6 rounded-lg space-y-4">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-mono text-gray-400">
                    Recording for: <strong className="text-white">{activeContestant.name}</strong>
                  </span>
                  <div className="flex gap-2">
                    {isRecording ? (
                      <button 
                        onClick={stopSpeechRecognition}
                        className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded text-xs font-mono font-bold flex items-center gap-1.5 transition-all text-white animate-pulse"
                      >
                        <MicOff className="w-4 h-4" /> Stop Recording
                      </button>
                    ) : (
                      <button 
                        onClick={() => startSpeechRecognition(activeContestant.id)}
                        className="px-4 py-2 bg-purple-600 hover:bg-purple-500 rounded text-xs font-mono font-bold flex items-center gap-1.5 transition-all text-white hover:glow-purple"
                      >
                        <Mic className="w-4 h-4" /> Start Recording
                      </button>
                    )}
                    <button 
                      onClick={() => updateContestantRawText(activeContestant.id, '')}
                      className="p-2 bg-black/40 border border-gray-600/30 rounded hover:border-red-500/50 hover:text-red-400 transition-colors"
                      title="Clear text"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <textarea 
                  value={activeContestant.raw_text} 
                  onChange={e => updateContestantRawText(activeContestant.id, e.target.value)}
                  placeholder={`Speak or type speech input for ${activeContestant.name} here...`}
                  rows={8}
                  className="w-full bg-black/60 border border-purple-500/15 rounded-lg p-4 text-sm font-mono text-gray-300 focus:outline-none focus:border-purple-500 leading-relaxed resize-none"
                />
              </div>

              <div className="flex justify-between items-center pt-4 font-mono">
                <button 
                  onClick={() => changeStep(1)}
                  className="border border-gray-600 hover:border-gray-500 text-gray-300 font-bold py-2.5 px-5 rounded-lg flex items-center gap-2 transition-all"
                >
                  <ArrowLeft className="w-4 h-4" /> Back to Setup
                </button>
                <button 
                  onClick={handleStartCompetition}
                  className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold tracking-wider py-3 px-6 rounded-lg flex items-center gap-2 shadow-lg transition-all hover:scale-[1.01] hover:glow-green"
                >
                  Submit for Judging <Play className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: RUNNING / JUDGING RESULTS */}
          {currentStep === 3 && (
            <div className="space-y-6">
              
              {/* Loading display */}
              {isRunning && (
                <div className="bg-[#120f24]/80 border-2 border-purple-500/30 rounded-xl p-10 backdrop-blur-md shadow-2xl flex flex-col items-center justify-center gap-5 text-center min-h-[300px]">
                  <div className="relative w-16 h-16">
                    <div className="absolute inset-0 border-4 border-purple-500/20 rounded-full"></div>
                    <div className="absolute inset-0 border-4 border-t-purple-500 rounded-full animate-spin"></div>
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-lg font-mono font-bold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-blue-400">
                      {statusText}
                    </h3>
                    <p className="text-xs text-gray-400 font-mono">Running local transcription refiners and dual-judge evaluation panel...</p>
                  </div>
                </div>
              )}

              {/* Final Verdict Banner */}
              {result && (
                <>
                  <div className="bg-gradient-to-r from-purple-950/30 via-slate-900/60 to-blue-950/30 border-2 border-yellow-500/40 rounded-xl p-6 backdrop-blur-md shadow-lg relative overflow-hidden flex flex-col items-stretch gap-5">
                    <div className="absolute -top-10 -right-10 w-36 h-36 bg-yellow-500/10 rounded-full blur-2xl"></div>
                    <div className="flex flex-col md:flex-row items-center gap-5">
                      <div className="p-3 bg-yellow-500/20 border border-yellow-500/40 rounded-xl text-yellow-500 shrink-0">
                        <Trophy className="w-8 h-8" />
                      </div>
                      <div className="flex-1 text-center md:text-left">
                        <span className="text-[10px] font-mono text-yellow-500 tracking-widest uppercase font-bold">
                          {result.consensus_result.verdict_type}
                        </span>
                        <h2 className="text-2xl font-extrabold text-white mt-1">
                          WINNER: <span className="text-yellow-400 underline decoration-yellow-400/40">{result.consensus_result.winner} Wins</span>
                        </h2>
                        <p className="text-sm text-gray-300 mt-2 italic font-sans leading-relaxed">
                          "{result.consensus_result.reasoning}"
                        </p>
                      </div>
                    </div>
                    {/* Standout Quality Box */}
                    {result.consensus_result.extraordinary_quality && (
                      <div className="mt-2 p-3 bg-purple-950/40 border border-purple-500/25 rounded-lg text-xs font-mono text-purple-300 flex items-start gap-2.5 shadow-inner">
                        <Sparkles className="w-4 h-4 text-yellow-400 shrink-0 mt-0.5 animate-pulse" />
                        <div>
                          <strong className="text-yellow-400 uppercase tracking-wider block mb-0.5">Standout Extraordinary Quality:</strong>
                          <span>{result.consensus_result.extraordinary_quality}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Transcripts List */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {result.contestants.map((c, idx) => (
                      <div key={idx} className="bg-[#120f24]/80 border border-purple-500/30 rounded-xl overflow-hidden shadow-xl flex flex-col">
                        <div className="bg-purple-950/40 border-b border-purple-500/20 px-4 py-3 flex justify-between items-center font-mono">
                          <span className="font-bold text-purple-300 uppercase tracking-wider">
                            {c.name} SPEECH
                          </span>
                        </div>
                        <div className="p-4 bg-black/30 font-mono text-xs text-gray-300 space-y-3">
                          <div>
                            <strong className="text-[10px] text-gray-500 block mb-1">RAW TRANSCRIPT:</strong>
                            <p className="italic text-gray-400">"{c.raw_text}"</p>
                          </div>
                          <div className="border-t border-purple-500/10 pt-2.5">
                            <strong className="text-[10px] text-purple-400 block mb-1">REFINED CLEAN VERSION:</strong>
                            <p className="text-purple-200">"{c.clean_text}"</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Scoreboard Panel */}
                  <div className="bg-[#120f24]/80 border border-purple-500/20 rounded-xl p-6 backdrop-blur-md shadow-xl">
                    <div className="flex border-b border-purple-500/20 mb-6 gap-2 overflow-x-auto">
                      <button 
                        onClick={() => setActiveJudgeTab('consensus')}
                        className={`pb-3 px-4 font-mono font-bold text-sm border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${activeJudgeTab === 'consensus' ? 'border-yellow-500 text-yellow-400' : 'border-transparent text-gray-400 hover:text-white'}`}
                      >
                        <Layers className="w-4 h-4" /> Consensus Scoreboard
                      </button>
                      <button 
                        onClick={() => setActiveJudgeTab('judge_reasoning')}
                        className={`pb-3 px-4 font-mono font-bold text-sm border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${activeJudgeTab === 'judge_reasoning' ? 'border-purple-500 text-purple-400' : 'border-transparent text-gray-400 hover:text-white'}`}
                      >
                        <Shield className="w-4 h-4" /> Reasoning Judge ({settings?.settings.models.judge_reasoning})
                      </button>
                      <button 
                        onClick={() => setActiveJudgeTab('judge_analytical')}
                        className={`pb-3 px-4 font-mono font-bold text-sm border-b-2 transition-all flex items-center gap-2 whitespace-nowrap ${activeJudgeTab === 'judge_analytical' ? 'border-emerald-500 text-emerald-400' : 'border-transparent text-gray-400 hover:text-white'}`}
                      >
                        <Shield className="w-4 h-4" /> Analytical Judge ({settings?.settings.models.judge_analytical})
                      </button>
                    </div>

                    {/* Consensus Scoreboards */}
                    {activeJudgeTab === 'consensus' && (
                      <div className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                          {result.contestants.map((c, idx) => {
                            const scores = result.consensus_result.contestants[c.name] || {
                              rubric_scores: {}, overall: 0
                            };
                            return (
                              <div key={idx} className="space-y-4">
                                <div className="flex justify-between items-center font-mono font-bold">
                                  <span className="text-purple-300 uppercase tracking-wider">{c.name} CONSENSUS</span>
                                  <span className="text-lg text-purple-300 font-extrabold">{scores.overall}/10</span>
                                </div>
                                <div className="space-y-3 font-mono">
                                  {rubric.map((barName, i) => {
                                    const score = scores.rubric_scores[barName] || 0;
                                    return (
                                      <div key={i} className="space-y-1">
                                        <div className="flex justify-between text-[10px] text-gray-400">
                                          <span>{barName}</span>
                                          <span>{score} / 10</span>
                                        </div>
                                        <div className="w-full bg-black/40 rounded-full h-1.5 overflow-hidden">
                                          <div className={`${idx % 2 === 0 ? "bg-purple-500" : "bg-blue-500"} h-full rounded-full`} style={{ width: `${score * 10}%` }}></div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Reasoning Judge Audits */}
                    {activeJudgeTab === 'judge_reasoning' && (
                      <div className="space-y-4">
                        <h3 className="text-md font-mono text-purple-400 font-bold mb-4">Reasoning Judge Audit</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                          {result.contestants.map((c, idx) => {
                            const details = result.judge_reasoning_result.contestants[c.name] || {
                              overall: 0, strengths: 'No data', weaknesses: 'No data'
                            };
                            return (
                              <div key={idx} className="space-y-4">
                                <div className="flex justify-between items-center font-mono font-bold">
                                  <span className="text-purple-300 uppercase">{c.name}</span>
                                  <span className="text-lg text-purple-300 font-extrabold">{details.overall}/10</span>
                                </div>
                                <div className="p-3 bg-purple-950/20 border border-purple-500/10 rounded-lg text-xs font-mono text-gray-300 space-y-2">
                                  <div><strong className="text-emerald-400">Strengths:</strong> {details.strengths}</div>
                                  <div><strong className="text-red-400">Weaknesses:</strong> {details.weaknesses}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="p-4 bg-black/40 border border-purple-500/20 rounded-lg mt-4 font-mono text-xs">
                          <strong className="text-purple-300">Judge A Reasoning Detail:</strong> {result.judge_reasoning_result.reasoning}
                        </div>
                      </div>
                    )}

                    {/* Analytical Judge Audits */}
                    {activeJudgeTab === 'judge_analytical' && (
                      <div className="space-y-4">
                        <h3 className="text-md font-mono text-emerald-400 font-bold mb-4">Analytical Judge Audit</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                          {result.contestants.map((c, idx) => {
                            const details = result.judge_analytical_result.contestants[c.name] || {
                              overall: 0, strengths: 'No data', weaknesses: 'No data'
                            };
                            return (
                              <div key={idx} className="space-y-4">
                                <div className="flex justify-between items-center font-mono font-bold">
                                  <span className="text-blue-300 uppercase">{c.name}</span>
                                  <span className="text-lg text-blue-300 font-extrabold">{details.overall}/10</span>
                                </div>
                                <div className="p-3 bg-blue-950/20 border border-blue-500/10 rounded-lg text-xs font-mono text-gray-300 space-y-2">
                                  <div><strong className="text-emerald-400">Strengths:</strong> {details.strengths}</div>
                                  <div><strong className="text-red-400">Weaknesses:</strong> {details.weaknesses}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="p-4 bg-black/40 border border-emerald-500/20 rounded-lg mt-4 font-mono text-xs">
                          <strong className="text-emerald-300">Judge B Analytical Detail:</strong> {result.judge_analytical_result.reasoning}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Reset/Start Over Button */}
                  <div className="flex justify-center pt-4 font-mono">
                    <button 
                      onClick={() => {
                        setContestants(prev => prev.map(c => ({ ...c, raw_text: '' })));
                        setResult(null);
                        if (contestants.length > 0) {
                          setActiveContestantId(contestants[0].id);
                        }
                        changeStep(1);
                      }}
                      className="px-6 py-2.5 border border-purple-500/30 hover:border-purple-500 text-purple-300 rounded-lg text-sm transition-all hover:scale-[1.01]"
                    >
                      Reset Arena & Start Over
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

        </div>

      </main>

      {/* Footer */}
      <footer className="border-t border-purple-500/10 bg-black/30 py-4 mt-auto font-mono">
        <div className="max-w-7xl mx-auto px-6 flex justify-between items-center text-xs text-purple-400/50">
          <span>LOCAL ENGINE: OLLAMA</span>
          <span>AI COLLABORATIVE ARENA © 2026</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
