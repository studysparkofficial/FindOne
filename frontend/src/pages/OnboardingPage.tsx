import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Camera, Check, Plus, X } from 'lucide-react';
import { AvatarCropperModal } from '../components/AvatarCropperModal';
import { GeneratedAvatar } from '../components/GeneratedAvatar';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { COUNTRIES_AND_STATES, getStatesForCountry } from '../data/locations';
import { goals, goalArt } from '../data/goals';
import { previewMode } from '../services/firebase';
import { CONNECTION_PREFERENCES, GENDER_LABELS, ROLE_STATUS_LABELS, type OnboardingDraft, type Gender, type RoleStatus } from '../types';
import '../styles/setup.css';

export function hasBasics(d: OnboardingDraft) {
  return Boolean(d.displayName.trim() && d.age && Number.isInteger(d.age) && d.age >= 13 && d.age <= 120 &&
    d.gender && d.gender !== 'unspecified' && d.roleStatus && d.roleStatus !== 'unspecified');
}

const titles = ['What’s your dream?', 'A little about you', 'Who would you like to meet?'];
const descriptions = [
  'Write in your own words or choose a starting point below.',
  'Your age helps us match you with people in your age group.',
  'Pick as many as you like. A shared schedule helps you make plans.',
];

export function OnboardingPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { firebaseUser, profile, onboardingDraft: draft, setOnboardingDraft, syncOnboardingToProfile,
    detectedLocation, setPendingMatch } = useAuth();
  const suggested = params.has('goal') ? goals[Number(params.get('goal'))] : undefined;
  const [step, setStep] = useState(0);
  const [photo, setPhoto] = useState<File | null>(null);
  const [tag, setTag] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [discoverable, setDiscoverable] = useState(profile?.isDiscoverable ?? false);
  const fileInput = useRef<HTMLInputElement>(null);
  const states = getStatesForCountry(draft.country);
  const remaining = Math.max(0,10 - draft.goalsText.trim().length);
  const patch = (values: Partial<OnboardingDraft>) => setOnboardingDraft(prev => ({ ...prev, ...values }));
  const addTag = () => {
    const clean = tag.trim();
    if (clean && draft.interests.length < 15 && !draft.interests.some(t => t.toLowerCase() === clean.toLowerCase())) {
      patch({interests: [...draft.interests,clean]});
    }
    setTag('');
  };
  useEffect(() => {
    if (!suggested || profile) return;
    setOnboardingDraft(prev => {
      if (prev.goalsText.trim() && !goals.some(g => g.example === prev.goalsText)) return prev;
      return {...prev, goalsText:suggested.example, connectionPreferences:[suggested.pref]};
    });
  }, [suggested, profile, setOnboardingDraft]);
  useEffect(() => { window.scrollTo({top:0, behavior:'instant'}); }, [step]);

  const next = async () => {
    if (saving) return;
    if (step === 0 && remaining) return setError('Tell us a little more about your goal.');
    if (step === 1 && !hasBasics(draft)) return setError('Add your name, age (13–120), gender and role.');
    setError('');
    if (step < 2) {
      if (step === 0) addTag();
      setStep(step + 1);
      return;
    }
    setSaving(true);
    try {
      if (firebaseUser && !(await syncOnboardingToProfile(discoverable))) throw new Error('Please sign in again.');
      setPendingMatch(null);
      navigate('/matching', {replace:true});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile. Please try again.');
      setSaving(false);
    }
  };

  return <div className="setup">
    <header>
      <button disabled={saving} onClick={() => { setError(''); if(step) setStep(step-1); else navigate('/'); }}><ArrowLeft size={18}/>Back</button>
      <button onClick={() => navigate('/')} aria-label="Home"><Logo size="sm" /></button>
      <span>Step {step + 1} of 3</span>
    </header>
    <main className="paper">
      <div className="progress" aria-hidden="true">{titles.map((t,i) => <span className={i<=step ? 'done':''} key={t}/>)}</div>
      <h1 className="page-title">{titles[step]}</h1>
      <p className="muted">{descriptions[step]}</p>
      <form className="fields" onSubmit={e => {e.preventDefault(); void next();}} onChange={() => setError('')}>
        {step === 0 && <>
          <textarea rows={4} maxLength={2000} aria-label="Your goal" placeholder="I’m learning to code and want a partner to build an app with me…" value={draft.goalsText} onChange={e=>patch({goalsText:e.target.value})}/>
          <div className="helper" aria-live="polite">{remaining ? 'Add at least ' + remaining + ' more characters' : '✓ Ready to match'}<span>{draft.goalsText.length}/2000</span></div>
          <div className="chips">
            {goals.map((g,i) => <button key={g.tag} type="button" aria-pressed={draft.goalsText===g.example}
              onClick={() => {
                const old = goals.find(o => o.example === draft.goalsText);
                patch({goalsText:g.example, connectionPreferences:Array.from(new Set([...draft.connectionPreferences.filter(p=>p !== old?.pref),g.pref]))});
                setError('');
              }}><span className="goal-art" style={goalArt(i)}/>{g.tag}</button>)}
          </div>
          <label htmlFor="tag">Interests <small>Optional</small></label>
          <div className="row">
            <input id="tag" maxLength={60} value={tag} disabled={draft.interests.length>=15}
              onChange={e=>setTag(e.target.value)} placeholder="Design, music, coding…"
              onKeyDown={e=>{ if (e.key==='Enter') {e.preventDefault(); addTag();} }}/>
            <button className="outline-action" type="button" disabled={!tag.trim()} onClick={addTag}><Plus size={16}/>Add</button>
          </div>
          <div className="chips">{draft.interests.map(t=><button type="button" key={t} onClick={()=>patch({interests:draft.interests.filter(v=>v!==t)})}>{t}<X size={14}/></button>)}</div>
        </>}
        {step === 1 && <>
          <div className="row">
            <GeneratedAvatar name={draft.displayName} avatarUrl={draft.avatarPreviewDataUrl || draft.avatarUrl} size="md"/>
            <input hidden ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{setPhoto(e.target.files?.[0]||null);e.target.value='';}}/>
            <button className="outline-action" type="button" onClick={()=>fileInput.current?.click()}><Camera size={17}/> {draft.avatarPreviewDataUrl?'Change photo':'Add a photo'}</button>
            {draft.avatarPreviewDataUrl && <button type="button" aria-label="Remove photo" onClick={()=>patch({avatarUrl:null,avatarPreviewDataUrl:null,avatarType:'generated'})}><X size={18}/></button>}
          </div>
          <div className="field-grid">
            <label>Name<input required maxLength={80} autoComplete="given-name" value={draft.displayName} placeholder="Your name" onChange={e=>patch({displayName:e.target.value})}/></label>
            <label>Age<input required type="number" min={13} max={120} inputMode="numeric" placeholder="Your age" value={draft.age ?? ''} onChange={e=>{
              const age=e.target.value ? Number(e.target.value) : null;
              patch({age,ageGroup:age && age <18 ? 'minor_13_17':'adult_18_plus'});
            }}/></label>
            <label>Gender<select required value={draft.gender==='unspecified'?'':draft.gender} onChange={e=>patch({gender:e.target.value as Gender})}>
              <option value="">Select gender</option>{Object.entries(GENDER_LABELS).filter(([k])=>k!=='unspecified').map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select></label>
            <label>Role<select required value={draft.roleStatus==='unspecified'?'':draft.roleStatus} onChange={e=>patch({roleStatus:e.target.value as RoleStatus})}>
              <option value="">Select your role</option>{Object.entries(ROLE_STATUS_LABELS).filter(([k])=>k!=='unspecified').map(([k,v])=><option key={k} value={k}>{v}</option>)}
            </select></label>
          </div>
          <details open={!!draft.country}>
            <summary>Location <small>Optional</small></summary>
            {detectedLocation?.country && <button type="button" className="mt-3 underline" onClick={()=>patch({country:detectedLocation.country||'',state:detectedLocation.state||''})}>Use {detectedLocation.country}</button>}
            <div className="field-grid mt-3">
              <label>Country<select value={draft.country} onChange={e=>patch({country:e.target.value,state:'',city:''})}><option value="">No country</option>{COUNTRIES_AND_STATES.map(c=><option key={c.code}>{c.name}</option>)}</select></label>
              <label>State or region{states.length ? <select value={draft.state} onChange={e=>patch({state:e.target.value})}><option value="">No region</option>{states.map(s=><option key={s}>{s}</option>)}</select> : <input maxLength={80} disabled={!draft.country} value={draft.state} onChange={e=>patch({state:e.target.value})}/>}</label>
            </div>
            <label>Show on profile<select value={draft.locationVisibility} onChange={e=>patch({locationVisibility:e.target.value as OnboardingDraft['locationVisibility']})}>
              <option value="hidden">Hide location</option><option value="country_only">Country only</option>
              {(draft.age ?? 18)>=18 && <option value="state_country">State and country</option>}
            </select></label>
          </details>
        </>}
        {step === 2 && <>
          <div className="chips">{CONNECTION_PREFERENCES.map(pref=>{
            const active=draft.connectionPreferences.includes(pref);
            return <button key={pref} type="button" aria-pressed={active} onClick={()=>patch({connectionPreferences:active?draft.connectionPreferences.filter(p=>p!==pref):[...draft.connectionPreferences,pref]})}>
              {active && <Check size={15}/>}{pref}</button>;
          })}</div>
          <div className="field-grid">
            <label>Availability<select value={draft.availability} onChange={e=>patch({availability:e.target.value as OnboardingDraft['availability']})}>
              <option value="unspecified">Any schedule</option><option value="flexible">Flexible</option><option value="weekdays">Weekdays</option><option value="evenings">Evenings</option><option value="weekends">Weekends</option>
            </select></label>
            <label>Commitment<select value={draft.commitmentLevel} onChange={e=>patch({commitmentLevel:e.target.value as OnboardingDraft['commitmentLevel']})}>
              <option value="unspecified">Any pace</option><option value="casual">Casual check-ins</option><option value="steady">Weekly</option><option value="deep">Deep collaboration</option>
            </select></label>
          </div>
          <label>Experience <small>Optional</small><textarea rows={2} maxLength={2000} value={draft.experienceText} placeholder="Where are you in your journey?" onChange={e=>patch({experienceText:e.target.value})}/></label>
          {firebaseUser ? <label className="row"><input type="checkbox" checked={discoverable} onChange={e=>setDiscoverable(e.target.checked)}/>List my profile in discovery</label> :
            <p className="muted">{previewMode ? 'Preview mode uses fictional profiles. Nothing is sent to other people.' : 'Explore privately as a guest. Sign in when you want to connect.'}</p>}
        </>}
        {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
        <button className="action w-full" type="submit" disabled={saving}>{saving?'Saving…':step===2?'Find my person':'Continue'} <ArrowRight size={18}/></button>
      </form>
    </main>
    {photo && <AvatarCropperModal file={photo} onCancel={()=>setPhoto(null)} onConfirm={({dataUrl})=>{patch({avatarPreviewDataUrl:dataUrl,avatarUrl:null,avatarType:'uploaded'});setPhoto(null);}}/>}
  </div>;
}
