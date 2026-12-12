import { useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Target, Trash2, X } from 'lucide-react';
import { clearConversationGoal, fetchConversationGoal, saveConversationGoal, updateConversationGoalStatus } from '../services/api';
import { loadLocalJson, saveLocalJson } from '../context/AuthContext';
import type { SharedWeeklyGoal, WeeklyGoalStatus } from '../types';

const labels = {in_progress:'In progress',on_track:'On track',completed:'Completed'};
interface Props {
  conversationId:string;
  goal:SharedWeeklyGoal|null;
  onChange:(next:SharedWeeklyGoal|null)=>void;
  sample?:boolean;
  suggestion?:string;
}

export function WeeklyGoal({conversationId, goal, onChange, sample, suggestion}:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title,setTitle] = useState('');
  const [note,setNote] = useState('');
  const [status,setStatus] = useState<WeeklyGoalStatus>('in_progress');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [confirm,setConfirm] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const [baseline,setBaseline] = useState<string|null>(null);
  const sampleKey = 'findone_sample_goal_'+conversationId;
  const open = async () => {
    setConfirm(false); setError(''); setNote(''); setLoaded(false);
    dialog.current?.showModal();
    setBusy(true);
    try {
      const current = sample ? loadLocalJson<SharedWeeklyGoal|null>(sampleKey,null) : await fetchConversationGoal(conversationId);
      onChange(current);
      setBaseline(current?.updatedAt ?? null);
      setTitle(current?.title ?? suggestion ?? '');
      setStatus(current?.status ?? 'in_progress');
      setLoaded(true);
    } catch { setError('Could not load your goal. Close and reopen to retry.'); }
    finally { setBusy(false); }
  };
  const save = async (remove=false) => {
    if (busy || !loaded) return;
    setBusy(true); setError('');
    try {
      let next:SharedWeeklyGoal|null=null;
      if (sample) {
        const now = new Date().toISOString();
        if (!remove) next={conversationId,title:title.trim(),status,updatedAt:now,createdByUid:'demo',lastCheckinByUid:'demo',lastCheckinAt:now};
        saveLocalJson(sampleKey,next);
        saveLocalJson(sampleKey+'_note',remove?'':note.trim());
      } else if(remove) await clearConversationGoal(conversationId);
      else if(goal) next=await updateConversationGoalStatus(conversationId,{title:title.trim(),status,checkin:true,checkinNote:note.trim()});
      else next=await saveConversationGoal(conversationId,title.trim(),status);
      onChange(next);
      dialog.current?.close();
    } catch { setError('Could not save this change. Please try again.'); }
    finally { setBusy(false); }
  };
  const changed=loaded && baseline!==(goal?.updatedAt ?? null);
  return <>
    <button type="button" className="goal-bar" onClick={open}>
      {goal?.status === 'completed' ? <CheckCircle2 size={18}/> : <Target size={18}/>}
      <span className="truncate">{goal?.title || 'Set a shared weekly goal'}</span>
      {goal && <strong>{labels[goal.status]}</strong>} <ChevronDown size={16}/>
    </button>
    <dialog ref={dialog} className="paper modal-sheet goal-modal" aria-label="Weekly goal" onCancel={e=>{if(busy)e.preventDefault();}}>
      <button className="close-x" disabled={busy} aria-label="Close" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      <h2>Our weekly goal</h2>
      {sample && <p>Demo only. Saved in this browser.</p>}
      {busy && !loaded && <p>Loading…</p>}
      {changed ? <p role="alert">This goal changed. Reopen it to see the latest update.</p> : loaded && (confirm ?
        <div><p>Remove “{goal?.title}” for both of you?</p>
          <button className="action mr-3" disabled={busy} onClick={()=>void save(true)}>Remove</button>
          <button disabled={busy} onClick={()=>setConfirm(false)}>Cancel</button></div> :
        <form className="fields" onSubmit={e=>{e.preventDefault(); void save();}}>
          <label>What will you do together?<input value={title} required minLength={2} maxLength={160} placeholder="Finish chapter three by Sunday" onChange={e=>setTitle(e.target.value)}/></label>
          {goal && <>
            <label>Progress<select value={status} onChange={e=>setStatus(e.target.value as WeeklyGoalStatus)}>{Object.entries(labels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
            <label>Check-in note <small>Optional</small><textarea rows={3} maxLength={240} value={note} onChange={e=>setNote(e.target.value)} placeholder="How did it go?"/></label>
            {goal.lastCheckinAt && <small>Last check-in · {new Date(goal.lastCheckinAt).toLocaleString()}</small>}
          </>}
          {!sample && <p className="text-sm">This update will be shared in your chat.</p>}
          <div className="row justify-between">
            <button className="action" type="submit" disabled={busy||title.trim().length<2}>{busy?'Saving…':goal?'Post check-in':'Set weekly goal'}</button>
            {goal && <button type="button" aria-label="Remove weekly goal" className="p-2" disabled={busy} onClick={()=>setConfirm(true)}><Trash2 size={18}/></button>}
          </div>
        </form>)}
      {error && <p role="alert">{error}</p>}
    </dialog>
  </>;
}
