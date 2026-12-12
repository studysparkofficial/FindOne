import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Check, Menu, Moon, Plus, Sun, X, Feather, MessagesSquare, Orbit } from 'lucide-react';
import { AuthModal } from '../components/AuthModal';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationsContext';
import { useTheme } from '../context/ThemeContext';
import { goals, goalArt } from '../data/goals';
import { previewMode } from '../services/firebase';
import { hasBasics } from './OnboardingPage';
import '../styles/landing.css';

const links = [['How it works', 'how-it-works'], ['Explore goals', 'goals'], ['FAQ', 'faq']];
const steps = [
  [Feather, 'Share your dream', 'Tell us what you want to do, where you are now, and who you’d like beside you.'],
  [Orbit, 'Find common ground', 'See one person at a time, with a reason you might click. Choose who to reach out to.'],
  [MessagesSquare, 'Make a plan', 'When you both agree to connect, start a private chat. Set a weekly goal and check in together.'],
] as const;
const questions = [
  ['Is FindOne a dating app?', 'FindOne matches people around shared goals. You can meet a study partner, a collaborator, or a friend. You choose the kind of connection you want.'],
  ['Do I need an account?', 'You can explore without an account. Sign in to send a request, save your profile, and start chatting after someone accepts.'],
  ['How does matching work?', 'FindOne compares your goals, interests, experience, schedule, and preferred pace. You can narrow the results with filters or revisit people you skipped.'],
  ['Who can see my profile?', 'A guest draft stays out of discovery. You decide whether to list your signed-in profile and how much of your location to show. You can change your visibility in Settings.'],
  ['How do I stay in control?', 'You can decline or withdraw requests, and block or report people from a conversation. Keep personal contact details private until you feel comfortable.'],
];

export function LandingPage() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { firebaseUser, profile, onboardingDraft } = useAuth();
  const { totalUnreadMessages } = useNotifications();
  const [authOpen, setAuthOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const ready = !!profile || (hasBasics(onboardingDraft) && onboardingDraft.goalsText.trim().length >= 10);
  const start = () => navigate(ready ? '/discover' : '/onboarding');
  const firstName = profile?.displayName.split(' ')[0];
  const label = ready ? 'Continue discovery' : 'Find my person';
  return (
    <div className="home" onKeyDown={e => { if (e.key === 'Escape') setMenu(false); }}>
      <div className="panorama">
        <div className="landscape" aria-hidden="true" />
        <header className="home-bar">
          <a href="#" aria-label="FindOne home"><Logo /></a>
          <nav aria-label="Primary navigation" className={menu ? 'menu-open' : ''}>
            {links.map(([name, id]) => <a key={id} href={'#' + id} onClick={e => { e.preventDefault(); setMenu(false); document.getElementById(id)?.scrollIntoView(); }}>{name}</a>)}
          </nav>
          <div className="home-actions">
            <button className="theme-switch" onClick={toggleTheme} aria-label={'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' mode'}>
              {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            {firebaseUser ? (
              <button className="sign-in" onClick={() => totalUnreadMessages ? navigate('/messages') : start()}>
                {totalUnreadMessages ? 'Messages (' + totalUnreadMessages + ')' : 'Open app'}
              </button>
            ) : <button className="sign-in" onClick={() => setAuthOpen(true)}>Sign in</button>}
            <button className="menu-toggle" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X/> : <Menu/>}</button>
          </div>
        </header>
        <section className="dream" aria-labelledby="headline">
          <h1 id="headline">Somewhere, someone<br />shares <em>your dream.</em></h1>
          <p>Meet a study partner, co-founder, or friend who’s<br className="desktop-break" /> working toward the same goal as you.</p>
          <button className="action" onClick={start}>{label}<ArrowRight size={20} /></button>
          <small>{firstName ? 'Welcome back, ' + firstName + '.' : ready ? 'Pick up where you left off.' : 'No account needed to get started.'}</small>
        </section>
      </div>
      <main>
        <section className="goal-section" id="goals">
          <h2>Who are you looking for?</h2>
          <div className="goal-grid">
            {goals.map(({label}, i) => (
              <button key={label} onClick={() => navigate(profile ? '/discover?lookingFor='+encodeURIComponent(goals[i].pref) : '/onboarding?goal=' + i)}>
                <span className="goal-art" style={goalArt(i)} />
                <span>{label}</span>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        </section>
        <section className="how" id="how-it-works">
          <h2>How it works</h2>
          <p>Different lives. Similar ambitions. One meaningful connection.</p>
          <div className="steps">
            {steps.map(([Icon,title,body], i) => <article key={title}>
              <span><Icon size={25} strokeWidth={1.6}/></span>
              <h3>{title}</h3><p>{body}</p>
              {i < 2 && <i aria-hidden="true" />}
            </article>)}
          </div>
          <button className="action" onClick={start}>Get started <ArrowRight size={18}/></button>
        </section>
        <section className="faq" id="faq">
          <h2>Common questions</h2>
          {questions.map(([q, a]) => <details key={q}><summary>{q}<Plus size={20}/></summary><p>{a}</p></details>)}
        </section>
      </main>
      <footer className="home-footer">
        <a href="#"><Logo size="sm"/></a>
        <span>© {new Date().getFullYear()} FindOne</span>
        <a href="#headline" onClick={e=>{e.preventDefault(); window.scrollTo(0,0);}}> Back to top ↑</a>
      </footer>
      {!previewMode ? (
        <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} headline="Welcome back"
          subheadline="Pick up your goals and conversations." initialMode="signin"
          onSuccess={() => { setAuthOpen(false); navigate('/discover'); }} />
      ) : authOpen && (
        <div className="modal-veil" onKeyDown={e => { if (e.key === 'Escape') setAuthOpen(false); }}>
          <section className="paper modal-sheet" role="dialog" aria-modal="true" aria-label="Guest access">
            <button className="close-x" aria-label="Close" autoFocus onClick={() => setAuthOpen(false)}><X/></button>
            <Logo/><h2>Try FindOne as a guest</h2>
            <p>Sign-in is unavailable in this preview. Explore sample matches and try a weekly goal. Your changes stay in this browser.</p>
            <button className="action" onClick={start}>Continue as guest <Check size={18}/></button>
          </section>
        </div>
      )}
    </div>
  );
}
