/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import { Mic, MicOff, Play, Volume2, User, BookOpen, Sparkles, MessageSquare } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { AudioQueue, SAMPLE_RATE_TTS, SAMPLE_RATE_LIVE, pcmToBase64 } from './lib/audio';

const TEACHER_VOICE = 'Kore';
const STUDENT_VOICE = 'Puck';

const SCRIPT = `Teacher: Good morning! How are you today?
Student: I am very well, thank you. And you?
Teacher: I am great, thanks for asking! Are you ready for class?
Student: Yes, teacher! I did all my homework last night.
Teacher: That is wonderful! I am really proud of you.
Student: Thank you! What are we doing today?
Teacher: We have a very fun activity planned. You will love it!
Student: Oh, that is exciting! I cannot wait.
Teacher: Me neither! Go put your bag away and we will start soon.
Student: Okay, teacher. See you inside!
Teacher: See you in a moment. Have a great morning!`;

const TEACHER_PROMPT = "You are Mrs. Thompson, a warm and encouraging teacher in her 30s. You speak with a calm, professional, yet deeply supportive tone. You always encourage your students and make them feel proud of their efforts.";
const STUDENT_PROMPT = "You are Leo, a cheerful and enthusiastic 12-year-old boy. You have a light, energetic, and very natural child's voice. You are eager to learn, love sharing your progress, and are always excited for new activities.";

export default function App() {
  const [activeTab, setActiveTab] = useState<'script' | 'live'>('script');
  const [isLiveActive, setIsLiveActive] = useState(false);
  const [isScriptPlaying, setIsScriptPlaying] = useState(false);
  const [liveRole, setLiveRole] = useState<'teacher' | 'student'>('teacher');
  const [messages, setMessages] = useState<{ role: string, text: string }[]>([]);
  
  const audioQueueRef = useRef<AudioQueue | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const liveSessionRef = useRef<any>(null);
  const aiRef = useRef<GoogleGenAI | null>(null);

  useEffect(() => {
    aiRef.current = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }, []);

  const playScript = async () => {
    if (isScriptPlaying) return;
    setIsScriptPlaying(true);
    
    try {
      const ai = aiRef.current;
      if (!ai) return;

      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-tts-preview",
        contents: [{ parts: [{ text: `TTS the following conversation between the Teacher and the Student with the specified character voices:
          Teacher profile: Warm, encouraging woman in her 30s.
          Student profile: Enthusiastic 12-year-old boy.
          
          ${SCRIPT}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                {
                  speaker: 'Teacher',
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: TEACHER_VOICE } }
                },
                {
                  speaker: 'Student',
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: STUDENT_VOICE } }
                }
              ]
            }
          }
        }
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        if (audioQueueRef.current) audioQueueRef.current.stop();
        audioQueueRef.current = new AudioQueue(SAMPLE_RATE_TTS);
        audioQueueRef.current.enqueue(base64Audio);
      }
    } catch (error) {
      console.error("Error playing script:", error);
    } finally {
      setTimeout(() => setIsScriptPlaying(false), 5000); // Rough duration 
    }
  };

  const startLiveConversation = async () => {
    if (isLiveActive) return;
    setIsLiveActive(true);
    setMessages([]);

    try {
      const ai = aiRef.current;
      if (!ai) return;

      if (audioQueueRef.current) audioQueueRef.current.stop();
      audioQueueRef.current = new AudioQueue(SAMPLE_RATE_LIVE);

      const instruction = liveRole === 'teacher' ? TEACHER_PROMPT : STUDENT_PROMPT;
      const voice = liveRole === 'teacher' ? TEACHER_VOICE : STUDENT_VOICE;

      const session = await ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        callbacks: {
          onopen: async () => {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            
            const audioContext = new AudioContext({ sampleRate: SAMPLE_RATE_LIVE });
            const source = audioContext.createMediaStreamSource(stream);
            const processor = audioContext.createScriptProcessor(4096, 1, 1);
            
            processor.onaudioprocess = (e) => {
              if (session.readyState === 1) { // OPEN
                const inputData = e.inputBuffer.getChannelData(0);
                const pcmData = new Int16Array(inputData.length);
                for (let i = 0; i < inputData.length; i++) {
                  pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
                }
                session.sendRealtimeInput({
                  audio: { data: pcmToBase64(pcmData), mimeType: 'audio/pcm;rate=16000' }
                });
              }
            };

            source.connect(processor);
            processor.connect(audioContext.destination);
          },
          onmessage: async (message) => {
            const base64Audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
            if (base64Audio && audioQueueRef.current) {
              audioQueueRef.current.enqueue(base64Audio);
            }

            if (message.serverContent?.modelTurn?.parts?.[0]?.text) {
               setMessages(prev => [...prev.slice(-10), { 
                 role: 'AI', 
                 text: message.serverContent.modelTurn.parts[0].text 
               }]);
            }
          },
          onclose: () => setIsLiveActive(false),
          onerror: (err) => {
            console.error("Live API Error:", err);
            setIsLiveActive(false);
          }
        },
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
          },
          systemInstruction: instruction,
        }
      });

      liveSessionRef.current = session;
    } catch (error) {
      console.error("Failed to start live session:", error);
      setIsLiveActive(false);
    }
  };

  const stopLiveConversation = () => {
    if (liveSessionRef.current) liveSessionRef.current.close();
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    setIsLiveActive(false);
  };

  return (
    <div className="flex h-screen bg-app-bg text-ink font-sans overflow-hidden">
      {/* Sidebar - Natural Tones Style */}
      <aside className="w-[280px] bg-sage text-white p-10 flex flex-col gap-10 shrink-0">
        <div className="sidebar-header">
          <h1 className="font-serif italic text-3xl mb-2">Bloom Hub</h1>
          <p className="text-sm opacity-90">Classroom Voice Lab</p>
        </div>

        <nav className="flex flex-col gap-3">
          <div className="text-[11px] uppercase tracking-wider opacity-70 mb-2">Navigation</div>
          <button 
            onClick={() => setActiveTab('script')}
            className={`w-full text-left px-5 py-3 rounded-2xl text-sm font-medium transition-all flex items-center gap-3 ${activeTab === 'script' ? 'bg-white/20 border border-white/20' : 'hover:bg-white/10 opacity-70 hover:opacity-100'}`}
          >
            <BookOpen size={18} />
            Morning Script
          </button>
          <button 
            onClick={() => setActiveTab('live')}
            className={`w-full text-left px-5 py-3 rounded-2xl text-sm font-medium transition-all flex items-center gap-3 ${activeTab === 'live' ? 'bg-white/20 border border-white/20' : 'hover:bg-white/10 opacity-70 hover:opacity-100'}`}
          >
            <Mic size={18} />
            Live Chat
          </button>
        </nav>

        <div className="bg-white/15 rounded-2xl p-5 border border-white/20 mt-auto">
          <h2 className="text-[11px] uppercase tracking-widest mb-3 opacity-90 font-bold">Participants</h2>
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-sage border border-white/30 flex items-center justify-center font-bold text-xs uppercase">MT</div>
              <div>
                <div className="text-sm font-medium">Mrs. Thompson</div>
                <div className="text-[10px] uppercase opacity-70 tracking-tighter">Teacher</div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-terracotta border border-white/30 flex items-center justify-center font-bold text-xs uppercase">LO</div>
              <div>
                <div className="text-sm font-medium">Leo</div>
                <div className="text-[10px] uppercase opacity-70 tracking-tighter">Student (Age 12)</div>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="text-[11px] uppercase opacity-60">System Ready</div>
          <div className="h-1 w-full bg-white/20 rounded-full mt-3 overflow-hidden">
            <motion.div 
              className="h-full bg-ochre"
              initial={{ width: 0 }}
              animate={{ width: isLiveActive || isScriptPlaying ? '100%' : '10%' }}
            />
          </div>
        </div>
      </aside>

      {/* Main View */}
      <main className="flex-grow flex flex-col p-10 overflow-hidden relative">
        <header className="flex justify-between items-end border-b-2 border-f7ede2 pb-5 mb-8">
          <div>
            <div className="text-[11px] uppercase tracking-widest opacity-60 font-bold mb-1">Current Session</div>
            <h2 className="font-serif text-3xl text-sage capitalize">{activeTab} Activity</h2>
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-widest opacity-60 font-bold mb-1">Status</div>
            <div className="text-lg font-medium text-sage flex items-center gap-2 justify-end">
              {(isLiveActive || isScriptPlaying) && <span className="w-2 h-2 rounded-full bg-terracotta animate-pulse" />}
              {isLiveActive ? 'Live Streaming' : isScriptPlaying ? 'Playing Audio' : 'Ready'}
            </div>
          </div>
        </header>

        <div className="flex-grow overflow-y-auto scrollbar-hide">
          <AnimatePresence mode="wait">
            {activeTab === 'script' ? (
              <motion.section 
                key="script"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="flex flex-col h-full"
              >
                <div className="flex-grow space-y-4 mb-8">
                  {SCRIPT.split('\n').map((line, i) => {
                    const [speaker, text] = line.split(': ');
                    const isTeacher = speaker === 'Teacher';
                    return (
                      <div key={i} className={`flex flex-col ${isTeacher ? 'items-start' : 'items-end'}`}>
                        <div className={`max-w-[75%] p-5 rounded-[24px] text-[15px] leading-relaxed relative ${
                          isTeacher 
                            ? 'bg-cream border border-[#efe5d9] rounded-bl-none' 
                            : 'bg-white border border-f7ede2 rounded-br-none'
                        }`}>
                          <span className={`text-[10px] uppercase tracking-widest font-bold mb-1 opacity-60 block ${
                            isTeacher ? 'text-sage' : 'text-terracotta'
                          }`}>
                            {speaker}
                          </span>
                          <p>{text}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <footer className="footer-actions flex gap-4 mt-auto">
                  <button 
                    onClick={playScript}
                    disabled={isScriptPlaying}
                    className="px-8 py-3 rounded-[30px] font-semibold text-sm bg-sage text-white hover:opacity-90 transition-all disabled:opacity-50 flex items-center gap-2"
                  >
                    {isScriptPlaying ? <Volume2 size={18} className="animate-pulse" /> : <Play size={18} fill="currentColor" />}
                    {isScriptPlaying ? 'Playing Audio...' : 'Play Script'}
                  </button>
                  <div className="ml-auto flex items-center text-sage italic font-serif text-sm">
                    {isScriptPlaying ? 'Audio Playback Active' : 'Select Play to Listen'}
                  </div>
                </footer>
              </motion.section>
            ) : (
              <motion.section 
                key="live"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="max-w-xl mx-auto flex flex-col items-center text-center py-10"
              >
                <div className="space-y-3 mb-10">
                  <h2 className="text-3xl font-serif text-sage italic leading-tight">Interactive Classroom</h2>
                  <p className="text-ink/70 text-sm">Choose your conversation partner and start a real-time voice exchange.</p>
                </div>

                <div className="flex bg-cream p-1.5 rounded-full gap-2 w-full max-w-sm mb-12">
                  <button 
                    onClick={() => setLiveRole('teacher')}
                    className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-full transition-all text-sm font-bold ${liveRole === 'teacher' ? 'bg-sage text-white shadow-sm' : 'text-sage/60 hover:text-sage'}`}
                  >
                    <User size={16} /> Mrs. Thompson
                  </button>
                  <button 
                    onClick={() => setLiveRole('student')}
                    className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-full transition-all text-sm font-bold ${liveRole === 'student' ? 'bg-sage text-white shadow-sm' : 'text-sage/60 hover:text-sage'}`}
                  >
                    <User size={16} /> Leo
                  </button>
                </div>

                <div className="relative mb-12">
                  <AnimatePresence>
                    {isLiveActive && (
                      <>
                        <motion.div 
                          className="absolute inset-0 rounded-full border border-sage/20"
                          initial={{ scale: 0.8, opacity: 0 }}
                          animate={{ scale: 1.6, opacity: 0 }}
                          transition={{ duration: 2, repeat: Infinity, ease: "easeOut" }}
                        />
                        <motion.div 
                          className="absolute inset-0 rounded-full border border-sage/40"
                          initial={{ scale: 0.8, opacity: 0 }}
                          animate={{ scale: 1.4, opacity: 0 }}
                          transition={{ duration: 2, repeat: Infinity, ease: "easeOut", delay: 0.5 }}
                        />
                      </>
                    )}
                  </AnimatePresence>
                  
                  <button 
                    onClick={isLiveActive ? stopLiveConversation : startLiveConversation}
                    className={`relative z-10 w-44 h-44 rounded-full flex flex-col items-center justify-center gap-3 shadow-xl transition-all active:scale-95 ${
                      isLiveActive ? 'bg-ink text-white' : 'bg-ochre text-ink border-4 border-white'
                    }`}
                  >
                    {isLiveActive ? <MicOff size={40} /> : <Mic size={40} />}
                    <span className="text-xs font-bold uppercase tracking-widest">{isLiveActive ? 'Stop' : 'Talk'}</span>
                  </button>
                </div>

                {messages.length > 0 && (
                  <div className="w-full bg-cream/40 rounded-[24px] p-6 border border-f7ede2 text-left space-y-4">
                    <div className="flex items-center gap-2 text-sage opacity-60">
                      <MessageSquare size={14} />
                      <span className="text-[10px] uppercase font-bold tracking-widest">Transcription</span>
                    </div>
                    <div className="space-y-2">
                      {messages.map((m, i) => (
                        <p key={i} className="text-sm text-ink/80">{m.text}</p>
                      ))}
                    </div>
                  </div>
                )}
              </motion.section>
            )}
          </AnimatePresence>
        </div>

        <footer className="mt-8 pt-6 border-t border-f7ede2 flex justify-between items-center bg-app-bg/80 backdrop-blur-sm z-10">
          <div className="flex gap-4">
            <button className="px-6 py-2 rounded-full bg-cream text-sage text-xs font-bold uppercase tracking-widest hover:bg-sage hover:text-white transition-colors">
              Session Notes
            </button>
            <button className="px-6 py-2 rounded-full bg-ochre/20 text-ochre text-xs font-bold uppercase tracking-widest hover:bg-ochre hover:text-ink transition-colors">
              Resources
            </button>
          </div>
          <p className="text-[10px] uppercase tracking-widest opacity-30 font-bold">Bloom Learning Systems</p>
        </footer>
      </main>
    </div>
  );
}
