import { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { loadLocalJson, saveLocalJson } from '../context/AuthContext';
import { goals } from '../data/goals';
import type { MatchProfile, SharedWeeklyGoal } from '../types';
import { WeeklyGoal } from './WeeklyGoal';

export function SampleConversation({ match, intro, close }: { match:MatchProfile; intro:string; close:()=>void }) {
  const key = 'findone_sample_goal_' + match.userId;
  const [goal, setGoal] = useState(()=>loadLocalJson<SharedWeeklyGoal|null>(key,null));
  const [messages, setMessages] = useState(()=>loadLocalJson<string[]>(key+'_messages',[]));
  const [text, setText] = useState(intro);
  const modal=useRef<HTMLDialogElement>(null);
  const feed=useRef<HTMLDivElement>(null);
  useEffect(()=>{ modal.current?.showModal(); },[]);
  useEffect(()=>{if(feed.current) feed.current.scrollTop=feed.current.scrollHeight;},[messages,goal]);
  const note=loadLocalJson(key+'_note','');
  return <dialog ref={modal} onCancel={close} className="paper modal-sheet goal-modal" aria-label="Sample conversation">
    <button className="close-x" aria-label="Close chat" onClick={close}><X/></button>
    <h2>{match.displayName}</h2>
    <p className="text-sm">Practice chat · Fictional profile. Messages stay in this browser.</p>
    <WeeklyGoal conversationId={match.userId} goal={goal} onChange={setGoal} sample suggestion={goals[Number(match.userId.split('-')[1])]?.milestone}/>
    <div ref={feed} className="ice-chat-feed flex max-h-[35vh] flex-col gap-3 overflow-auto rounded-xl p-4 text-sm">
      <div className="ice-bubble-other max-w-[85%] rounded-xl p-3">What’s one thing we could do together this week? Let’s set a goal above.</div>
      {messages.map((msg,i)=><div key={i} className="ice-bubble-mine max-w-[85%] self-end rounded-xl p-3">{msg}</div>)}
      {goal && <div className="ice-bubble-other rounded-xl p-3">{goal.title}{note && ' · '+note}</div>}
    </div>
    <form className="fields" onSubmit={e=>{
      e.preventDefault();
      if(!text.trim()) return;
      const next=[...messages,text.trim()].slice(-50);
      setMessages(next); saveLocalJson(key+'_messages',next); setText('');
    }}>
      <div className="row"><input autoComplete="off" value={text} maxLength={500} placeholder="Write a message…" aria-label="Message" onChange={e=>setText(e.target.value)}/>
      <button className="action" aria-label="Send practice message" disabled={!text.trim()}><Send size={17}/></button></div>
    </form>
    <button className="mt-4 text-sm underline" onClick={()=>{
      setGoal(null);setMessages([]);setText('');
      saveLocalJson(key,null);saveLocalJson(key+'_note','');saveLocalJson(key+'_messages',[]);
    }}>Clear practice chat</button>
  </dialog>;
}
