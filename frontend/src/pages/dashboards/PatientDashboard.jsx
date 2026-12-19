import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import * as api from '../../services/api';
import useLiveMonitor from '../../hooks/useLiveMonitor';
import useCameraStream from '../../hooks/useCameraStream';
import useRepeatingAlarm, { isWithinAlarmWindow } from '../../hooks/useRepeatingAlarm';
import { playAlertTone } from '../../utils/alertTone';
import { getCurrentPosition } from '../../utils/location';
import ThemeToggle from '../../components/ThemeToggle';
import AlertBanner from '../../components/AlertBanner';
import Icon from '../../components/Icon';
import '../../styles/dashboards-v2.css';

const REFRESH_MS = 5000;
const LANG_KEY = 'patient_language';
const SILENCED_KEY = 'patient_silenced_fall_id';
const LANGUAGES = ['Amharic', 'Afaan Oromo', 'English'];

const STATE_META = {
  Walking: { color: '#0ea5e9', icon: 'walk' },
  Standing: { color: '#38bdf8', icon: 'stand' },
  Sitting: { color: '#22c55e', icon: 'sit' },
  Resting: { color: '#86efac', icon: 'pause' },
  Lying: { color: '#a78bfa', icon: 'bed' },
  Sleeping: { color: '#6d28d9', icon: 'sleep' },
};
const STATES = Object.keys(STATE_META);

const REST_LABEL = {
  Absent: 'No person in view',
  Fall: 'Fall',
  Walking: 'Walking',
  Standing: 'Standing',
  Sitting: 'Sitting',
  Resting: 'Resting',
  Lying: 'Lying down',
  Sleeping: 'Sleeping',
  Other: 'Other',
};

// The database stores times in UTC without a timezone marker
function formatTime(value) {
  if (!value) return '—';
  const iso = /[Zz]|[+-]\d{2}:\d{2}$/.test(value) ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatMinutes(value) {
  const number = Number(value || 0);
  return number >= 10 ? number.toFixed(0) : number.toFixed(1);
}

function initials(name) {
  return (name || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

export default function PatientDashboard() {
  const { user, logout, updateUser } = useAuth();
  const navigate = useNavigate();

  const { status: live, connected, fallEvent, error: liveError } = useLiveMonitor();
  const running = Boolean(live?.running);
  const camera = useCameraStream(running);

  const [falls, setFalls] = useState([]);
  const [assistance, setAssistance] = useState(null);
  const [caregivers, setCaregivers] = useState([]);
  const [summary, setSummary] = useState(null);
  const [activity, setActivity] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('all');
  const [activeNav, setActiveNav] = useState('top');
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [assistBusy, setAssistBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [profileSaving, setProfileSaving] = useState('');
  const [profileMsg, setProfileMsg] = useState({ type: '', text: '' });
  const [language, setLanguage] = useState(() => localStorage.getItem(LANG_KEY) || 'Amharic');

  const [displayName, setDisplayName] = useState(user.full_name);
  const [nameInput, setNameInput] = useState(user.full_name);
  const [phone, setPhone] = useState('');
  const [place, setPlace] = useState('');

  const [silencedId, setSilencedId] = useState(() => localStorage.getItem(SILENCED_KEY));

  const loadAll = useCallback(async () => {
    try {
      const [history, latest, team, stats, days] = await Promise.all([
        api.getMyFalls(),
        api.getLatestAssistance(),
        api.getMyCaregivers(),
        api.getPatientSummary(),
        api.getPatientActivity(7),
      ]);
      setFalls(history);
      setAssistance(latest);
      setCaregivers(team);
      setSummary(stats);
      setActivity(days);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const timer = setInterval(loadAll, REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadAll]);

  useEffect(() => {
    api.getProfile()
      .then((me) => {
        setPhone(me.phone || '');
        setPlace(me.place_label || '');
      })
      .catch(() => {});
  }, []);

  // A new confirmed fall: refresh the data and play the tone once
  useEffect(() => {
    if (fallEvent) {
      loadAll();
      playAlertTone();
    }
  }, [fallEvent, loadAll]);

  const fallActive = live?.fall_state === 'Fall Detected';
  const waiting = assistance?.status === 'open';

  // The alert follows the newest unacknowledged fall in the database
  const activeFall = useMemo(
    () => falls.find((f) => !f.acknowledged_at && isWithinAlarmWindow(f.detected_at)) || null,
    [falls]
  );

  const alertOn = Boolean(activeFall) || fallActive;
  const alertId = activeFall ? String(activeFall.id) : alertOn ? 'live' : null;
  const silenced = alertId !== null && silencedId === alertId;

  useEffect(() => {
    if (!alertOn) {
      localStorage.removeItem(SILENCED_KEY);
      setSilencedId(null);
    }
  }, [alertOn]);

  useRepeatingAlarm(alertOn && !silenced);

  const stopSound = () => {
    if (!alertId) return;
    localStorage.setItem(SILENCED_KEY, alertId);
    setSilencedId(alertId);
  };

  const filteredFalls = useMemo(() => {
    if (historyFilter === 'open') return falls.filter((f) => !f.acknowledged_at);
    if (historyFilter === 'seen') return falls.filter((f) => f.acknowledged_at);
    return falls;
  }, [falls, historyFilter]);

  const todayMax = Math.max(1, ...STATES.map((s) => summary?.today_minutes?.[s] || 0));
  const days = activity?.days || [];
  const dayMax = Math.max(1, ...days.map((d) => d.total));

  const restKey = live?.rest_state || 'Absent';
  const restIcon = restKey === 'Fall' ? 'fall' : (STATE_META[restKey]?.icon || 'users');

  const toggleMonitoring = async () => {
    setBusy(true);
    setError('');
    try {
      if (running) {
        await api.stopMonitoring();
      } else {
        await api.startMonitoring(await getCurrentPosition());
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const requestHelp = async () => {
    setAssistBusy(true);
    setError('');
    setNotice('');
    try {
      setAssistance(await api.requestAssistance(await getCurrentPosition()));
      setNotice('Help request sent to your caregiver.');
    } catch (err) {
      setError(err.message);
    } finally {
      setAssistBusy(false);
    }
  };

  const saveName = async (e) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) {
      setProfileMsg({ type: 'err', text: 'Name cannot be empty.' });
      return;
    }
    setProfileSaving('name');
    setProfileMsg({ type: '', text: '' });
    try {
      const saved = await api.updateName(trimmed);
      setDisplayName(saved.full_name);
      setNameInput(saved.full_name);
      updateUser({ full_name: saved.full_name });
      setProfileMsg({ type: 'ok', text: 'Name updated.' });
    } catch (err) {
      setProfileMsg({ type: 'err', text: err.message });
    } finally {
      setProfileSaving('');
    }
  };

  const savePhone = async (e) => {
    e.preventDefault();
    setProfileSaving('phone');
    setProfileMsg({ type: '', text: '' });
    try {
      const saved = await api.savePhone(phone.trim());
      setPhone(saved.phone || '');
      setProfileMsg({ type: 'ok', text: 'Phone number saved.' });
    } catch (err) {
      setProfileMsg({ type: 'err', text: err.message });
    } finally {
      setProfileSaving('');
    }
  };

  const savePlace = async (e) => {
    e.preventDefault();
    setProfileSaving('place');
    setProfileMsg({ type: '', text: '' });
    try {
      const saved = await api.savePlace(place.trim());
      setPlace(saved.place_label || '');
      setProfileMsg({ type: 'ok', text: 'Place saved.' });
    } catch (err) {
      setProfileMsg({ type: 'err', text: err.message });
    } finally {
      setProfileSaving('');
    }
  };

  const changeLanguage = (e) => {
    setLanguage(e.target.value);
    localStorage.setItem(LANG_KEY, e.target.value);
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const firstName = displayName.split(' ')[0];
  const openFallsCount = falls.filter((f) => !f.acknowledged_at).length;

  return (
    <div className="pt">
      <aside className={`pt-side ${menuOpen ? 'open' : ''}`}>
        <div className="dash-side-head">
          <div className="logo pt-logo">SafeMotion <span>AI</span></div>
          <button
            type="button"
            className="dash-menu-btn"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          >
            <Icon name={menuOpen ? 'x' : 'list'} size={20} />
            {openFallsCount > 0 && <span className="dash-menu-badge">{openFallsCount}</span>}
          </button>
        </div>

        <div className="dash-side-drawer">
          <p className="dv2-nav-label">Navigation</p>
          <a
            className={`pt-link ${activeNav === 'top' ? 'on' : ''}`}
            href="#top"
            onClick={() => {
              setActiveNav('top');
              setMenuOpen(false);
            }}
          >
            <Icon name="dashboard" size={18} />
            <span>Home</span>
          </a>
          <a
            className={`pt-link ${activeNav === 'activity' ? 'on' : ''}`}
            href="#activity"
            onClick={() => {
              setActiveNav('activity');
              setMenuOpen(false);
            }}
          >
            <Icon name="activity" size={18} />
            <span>My activity</span>
          </a>
          <a
            className={`pt-link ${activeNav === 'history' ? 'on' : ''}`}
            href="#history"
            onClick={() => {
              setActiveNav('history');
              setMenuOpen(false);
            }}
          >
            <Icon name="alert" size={18} />
            <span>My history</span>
            {openFallsCount > 0 && <span className="dv2-link-count alert">{openFallsCount}</span>}
          </a>
          <a
            className={`pt-link ${activeNav === 'profile' ? 'on' : ''}`}
            href="#profile"
            onClick={() => {
              setActiveNav('profile');
              setMenuOpen(false);
            }}
          >
            <Icon name="profile" size={18} />
            <span>Profile</span>
          </a>

          <div className="dv2-side-foot">
            <div className="dv2-side-user">
              <span className="dv2-side-avatar">{initials(displayName)}</span>
              <div>
                <b>{displayName}</b>
                <span>Patient</span>
              </div>
            </div>
            <button
              className="pt-link"
              onClick={() => {
                setMenuOpen(false);
                handleLogout();
              }}
            >
              <Icon name="logout" size={18} />
              Log out
            </button>
          </div>
        </div>
      </aside>

      <main className="pt-main" id="top">
        <header className="dv2-header">
          <div>
            <p className="eyebrow">Patient</p>
            <h2 className="pt-title">Hello, {firstName}</h2>
            <p className="muted pt-small">Personal fall monitoring and daily activity overview</p>
          </div>
          <div className="dv2-header-actions">
            <span className="pill">
              <span className={`dot ${connected ? '' : 'off'}`} />
              {connected ? 'Live' : 'Offline'}
            </span>
            <ThemeToggle />
          </div>
        </header>

        <AlertBanner language={language} kind={alertOn ? 'fall' : null} name={displayName} />

        {alertOn && (
          <div className="pt-alert-actions">
            <button className="btn btn-sm" onClick={stopSound} disabled={silenced}>
              {silenced ? 'Alert sound stopped' : 'Stop alert sound'}
            </button>
            <span className="muted pt-alert-note">
              The alert stays on screen until your caregiver acknowledges it.
            </span>
          </div>
        )}

        {(error || liveError) && <p className="dv2-notice err">{error || liveError}</p>}
        {notice && <p className="dv2-notice ok">{notice}</p>}

        <div className="dv2-stats">
          <div className="glass dv2-stat">
            <div className="dv2-tile blue"><Icon name="activity" size={20} /></div>
            <div>
              <span className="muted pt-small">Active today</span>
              <div className="dv2-stat-value">{formatMinutes(summary?.total_today_minutes)} min</div>
            </div>
          </div>
          <div className="glass dv2-stat">
            <div className="dv2-tile rose"><Icon name="alert" size={20} /></div>
            <div>
              <span className="muted pt-small">Falls this week</span>
              <div className="dv2-stat-value">{summary?.falls_week ?? 0}</div>
            </div>
          </div>
          <div className="glass dv2-stat">
            <div className="dv2-tile mint"><Icon name="shield" size={20} /></div>
            <div>
              <span className="muted pt-small">Falls in total</span>
              <div className="dv2-stat-value">{summary?.falls_total ?? 0}</div>
            </div>
          </div>
          <div className="glass dv2-stat">
            <div className="dv2-tile lavender"><Icon name="users" size={20} /></div>
            <div>
              <span className="muted pt-small">Caregivers</span>
              <div className="dv2-stat-value">{caregivers.length}</div>
            </div>
          </div>
        </div>

        <div className="pt-grid2">
          <section className="glass pt-monitor">
            <p className="eyebrow">Monitoring status</p>
            <h3 className="pt-status">{running ? 'Active' : 'Paused'}</h3>
            <p className="muted">
              {running
                ? `Posture: ${live.posture} · Activity: ${live.activity}`
                : 'Camera is off'}
            </p>

            <div className="pt-cam">
              {running ? (
                <>
                  {camera.frameUrl ? (
                    <img className="pt-cam-img" src={camera.frameUrl} alt="Your camera view" />
                  ) : (
                    <span className="pt-cam-off">{camera.error || 'Connecting to camera…'}</span>
                  )}
                  <span className="pt-chip pt-chip-left">Mirror view</span>
                  <span className="pt-chip pt-chip-right">
                    <span className={`pt-chip-dot ${camera.connected ? '' : 'off'}`} />
                    {camera.connected ? 'Camera on' : camera.error ? 'No video' : 'Connecting…'}
                  </span>
                </>
              ) : (
                <span className="pt-cam-off">Camera is off</span>
              )}
            </div>

            <button className="pt-round" onClick={toggleMonitoring} disabled={busy}>
              {busy ? 'Please wait…' : running ? (<>Stop<br />monitoring</>) : (<>Start<br />monitoring</>)}
            </button>

            <p className="muted" style={{ fontSize: 13, marginTop: 14 }}>
              Video is processed on this device and is not saved.
            </p>

            {live?.error && (
              <p className="dv2-notice err" style={{ marginTop: 12, marginBottom: 0 }}>{live.error}</p>
            )}
          </section>

          <div className="pt-stack">
            <section className="glass dv2-card">
              <div className="dv2-head">
                <h3 className="dv2-title">Current status</h3>
                <span className={`dv2-badge ${running ? 'ok' : ''}`}>
                  {running ? 'Monitoring' : 'Not monitoring'}
                </span>
              </div>

              <div className="dv2-row">
                <span>Activity now</span>
                <span className="dv2-state">
                  {running ? (
                    <>
                      <Icon name={restIcon} size={16} />
                      {REST_LABEL[restKey] || restKey}
                    </>
                  ) : (
                    <span className="muted">Not monitoring</span>
                  )}
                </span>
              </div>
              <div className="dv2-row">
                <span>Posture</span>
                <span>{running ? live.posture : '—'}</span>
              </div>
              <div className="dv2-row">
                <span>Movement</span>
                <span>{running ? live.activity : '—'}</span>
              </div>
              <div className="dv2-row">
                <span>Last update</span>
                <span className="muted">{running ? formatTime(live.updated_at) : '—'}</span>
              </div>
              <div className="dv2-row">
                <span>Last fall</span>
                <span className="muted">{formatTime(summary?.last_fall_at)}</span>
              </div>
            </section>

            <section className="glass" style={{ borderColor: 'rgba(14, 165, 233, 0.35)' }}>
              <h3 style={{ marginBottom: 6 }}>Need help?</h3>
              <p className="muted" style={{ fontSize: 14, marginBottom: 16 }}>
                Send a request to your caregiver. Your place and location are included.
              </p>
              <button
                className="btn btn-primary pt-block"
                onClick={requestHelp}
                disabled={assistBusy || waiting || caregivers.length === 0}
              >
                {waiting ? 'Request sent · waiting for caregiver' : 'Request caregiver assistance'}
              </button>

              {caregivers.length === 0 && (
                <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                  No caregiver is assigned to you yet.
                </p>
              )}
              {assistance?.status === 'acknowledged' && !waiting && (
                <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
                  Your caregiver responded to your last request.
                </p>
              )}
            </section>

            <section className="glass">
              <h3 style={{ marginBottom: 6 }}>Your caregivers</h3>
              {caregivers.length === 0 && (
                <p className="muted" style={{ fontSize: 14 }}>Not assigned yet.</p>
              )}
              {caregivers.map((c) => (
                <div className="pt-row" key={c.id}>
                  <span>{c.full_name}</span>
                  {c.phone ? (
                    <a className="pt-call" href={`tel:${c.phone}`}>{c.phone}</a>
                  ) : (
                    <span className="muted">No phone saved</span>
                  )}
                </div>
              ))}
            </section>
          </div>
        </div>

        <div className="dv2-section-head" id="activity">
          <div>
            <h3>Activity overview</h3>
            <p>Daily movement breakdown and 7-day history recorded while monitoring runs.</p>
          </div>
          <span className="dv2-badge info">{formatMinutes(summary?.total_today_minutes)} min today</span>
        </div>

        <div className="dv2-activity-grid">
          <section className="glass dv2-card">
            <div className="dv2-head">
              <div>
                <h3 className="dv2-title">Last 7 days</h3>
                <p className="muted pt-small">Stacked minutes by movement state</p>
              </div>
              <span className="dv2-badge">{days.length} {days.length === 1 ? 'day' : 'days'}</span>
            </div>

            <div className="dv2-legend">
              {STATES.map((state) => (
                <span key={state}>
                  <i style={{ background: STATE_META[state].color }} />
                  {state}
                </span>
              ))}
            </div>

            {days.length === 0 ? (
              <div className="dv2-empty-box">
                <Icon name="activity" size={22} />
                <p>No activity recorded yet. Activity appears here while monitoring runs.</p>
              </div>
            ) : (
              <div className="dv2-stack-wrap">
                <div className="dv2-chart">
                  {days.map((day) => (
                    <div className="dv2-col" key={day.date} title={`${day.date}: ${formatMinutes(day.total)} min`}>
                      <span className="dv2-stack-total">{formatMinutes(day.total)}</span>
                      <div className="dv2-stack" style={{ height: `${(day.total / dayMax) * 100}%` }}>
                        {STATES.map((state) =>
                          day.states[state] > 0 ? (
                            <div
                              key={state}
                              style={{ flexGrow: day.states[state], background: STATE_META[state].color }}
                            />
                          ) : null
                        )}
                      </div>
                      <span>{day.date.slice(5)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="glass dv2-card">
            <div className="dv2-head">
              <div>
                <h3 className="dv2-title">Today's breakdown</h3>
                <p className="muted pt-small">Share of time recorded today</p>
              </div>
              <span className="dv2-badge ok">{formatMinutes(summary?.total_today_minutes)} min</span>
            </div>

            <div className="dv2-breakdown-list">
              {STATES.map((state) => {
                const value = summary?.today_minutes?.[state] || 0;
                const totalToday = Number(summary?.total_today_minutes || 0);
                const pct = totalToday > 0 ? Math.round((value / totalToday) * 100) : 0;
                return (
                  <div className="dv2-breakdown-row" key={state}>
                    <div className="dv2-breakdown-top">
                      <span className="dv2-bar-label">
                        <Icon name={STATE_META[state].icon} size={16} /> {state}
                      </span>
                      <span className="muted pt-small">
                        <b style={{ color: 'var(--text)' }}>{formatMinutes(value)} min</b> · {pct}%
                      </span>
                    </div>
                    <div className="dv2-bar-track">
                      <div
                        className="dv2-bar-fill"
                        style={{
                          width: `${(value / todayMax) * 100}%`,
                          background: STATE_META[state].color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <section className="glass dv2-card" id="history">
          <div className="dv2-head">
            <div>
              <h3 className="dv2-title">My fall history</h3>
              <p className="muted pt-small">
                Showing {filteredFalls.length} of {falls.length} recorded event(s)
              </p>
            </div>
            <div className="dv2-filter-pills" role="tablist" aria-label="Filter fall history">
              {[
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Not yet seen' },
                { id: 'seen', label: 'Seen' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`dv2-filter-pill ${historyFilter === item.id ? 'on' : ''}`}
                  onClick={() => setHistoryFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {filteredFalls.length === 0 ? (
            <div className="dv2-empty-box">
              <Icon name="shield" size={22} />
              <p>
                {falls.length === 0
                  ? 'No falls recorded yet. Stay safe!'
                  : 'No falls match this filter.'}
              </p>
            </div>
          ) : (
            <div className="dv2-history-list">
              {filteredFalls.map((fall) => (
                <div className="dv2-history-item" key={fall.id}>
                  <div className="dv2-history-left">
                    <div className={`dv2-tile ${fall.acknowledged_at ? 'mint' : 'rose'}`}>
                      <Icon name={fall.acknowledged_at ? 'shield' : 'alert'} size={18} />
                    </div>
                    <div>
                      <b>{fall.fall_type}</b>
                      <p>
                        {formatTime(fall.detected_at)}
                        {fall.place_label ? ` · ${fall.place_label}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className={`dv2-badge ${fall.acknowledged_at ? 'ok' : 'alert'}`}>
                    <span className="dv2-status-dot" />
                    {fall.acknowledged_at ? 'Seen by caregiver' : 'Not yet seen'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="dv2-section-head" id="profile">
          <div>
            <h3>Profile &amp; preferences</h3>
            <p>Manage your contact details, camera place label, and alert language.</p>
          </div>
        </div>

        <div className="dv2-profile-grid">
          <section className="glass dv2-profile-card">
            <div className="dv2-profile-banner" />
            <div className="dv2-profile-body">
              <div className="dv2-avatar-lg">{initials(displayName)}</div>
              <h3 className="dv2-title">{displayName}</h3>
              <p className="muted pt-small" style={{ marginBottom: 12 }}>{user.email}</p>
              <span className="dv2-badge info">
                <span className="dv2-status-dot" /> Patient
              </span>

              <div className="dv2-row" style={{ marginTop: 18 }}>
                <span>Account email</span>
                <span className="muted">{user.email}</span>
              </div>
              <div className="dv2-row">
                <span>Assigned caregivers</span>
                <b>{caregivers.length}</b>
              </div>
              <div className="dv2-row">
                <span>Camera place</span>
                <span className="muted">{place || 'Not set'}</span>
              </div>

              <div className="field" style={{ marginTop: 16, marginBottom: 0 }}>
                <label htmlFor="pf-language">Alert language</label>
                <select id="pf-language" value={language} onChange={changeLanguage}>
                  {LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>{lang}</option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className="glass dv2-card" style={{ marginBottom: 0 }}>
            <h3 className="dv2-title" style={{ marginBottom: 14 }}>Edit contact details</h3>

            {profileMsg.text && (
              <p className={`dv2-notice ${profileMsg.type === 'ok' ? 'ok' : 'err'}`}>
                {profileMsg.text}
              </p>
            )}

            <form onSubmit={saveName} className="dv2-form">
              <div className="field">
                <label htmlFor="pf-name">Full name</label>
                <input
                  id="pf-name"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  required
                />
              </div>
              <button className="btn btn-sm btn-primary" type="submit" disabled={profileSaving === 'name'}>
                {profileSaving === 'name' ? 'Saving…' : 'Save name'}
              </button>
            </form>

            <form onSubmit={savePhone} className="dv2-form" style={{ marginTop: 18 }}>
              <div className="field">
                <label htmlFor="pf-phone">Phone number (shown to your caregiver)</label>
                <input
                  id="pf-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+251 911 234 567"
                />
              </div>
              <button className="btn btn-sm btn-primary" type="submit" disabled={profileSaving === 'phone'}>
                {profileSaving === 'phone' ? 'Saving…' : 'Save phone'}
              </button>
            </form>

            <form onSubmit={savePlace} className="dv2-form" style={{ marginTop: 18 }}>
              <div className="field">
                <label htmlFor="pf-place">Where the camera is (for example: Home · Bedroom)</label>
                <input
                  id="pf-place"
                  value={place}
                  onChange={(e) => setPlace(e.target.value)}
                  placeholder="Home · Bedroom"
                />
              </div>
              <button className="btn btn-sm btn-primary" type="submit" disabled={profileSaving === 'place'}>
                {profileSaving === 'place' ? 'Saving…' : 'Save place'}
              </button>
              <p className="dv2-msg">
                Your location is shared only when you press Start monitoring or Request help, and only
                with your assigned caregivers.
              </p>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}