import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import * as api from '../../services/api';
import useLiveMonitor from '../../hooks/useLiveMonitor';
import useRepeatingAlarm, { isWithinAlarmWindow } from '../../hooks/useRepeatingAlarm';
import useVoiceAlert from '../../hooks/useVoiceAlert';
import { playAlertTone } from '../../utils/alertTone';
import { speakAlert, voiceNote } from '../../utils/voiceAlert';
import { locationText, mapLink } from '../../utils/location';
import ThemeToggle from '../../components/ThemeToggle';
import AlertBanner from '../../components/AlertBanner';
import Icon from '../../components/Icon';
import '../../styles/dashboards-v2.css';

const REFRESH_MS = 5000;
const ACTIVITY_MS = 30000;
const LANG_KEY = 'caregiver_voice_language';
const SPEAK_KEY = 'caregiver_speak_alerts';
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
const REST_ICON = { Absent: 'users', Fall: 'fall', Other: 'info', ...Object.fromEntries(
  Object.entries(STATE_META).map(([k, v]) => [k, v.icon])
) };

// The database stores times in UTC without a timezone marker
function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value.replace(' ', 'T') + 'Z');
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatMinutes(value) {
  const number = Number(value || 0);
  return number >= 10 ? number.toFixed(0) : number.toFixed(1);
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function initials(name) {
  return (name || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

function downloadCsv(filename, headers, rows) {
  const escapeCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

// Calls the patient's saved number, or shows that none is saved
function CallButton({ phone }) {
  if (!phone) {
    return (
      <button className="btn btn-sm cg-danger" disabled title="No phone number saved">
        No phone saved
      </button>
    );
  }
  return (
    <a className="btn btn-sm cg-danger" href={`tel:${phone}`} title={phone}>
      Call patient
    </a>
  );
}

// Shows time, place and coordinates, with a map link when coordinates exist
function LocationLine({ time, place, latitude, longitude }) {
  const hasMap = latitude != null && longitude != null;
  return (
    <p className="muted cg-small">
      {formatTime(time)} · {locationText(place, latitude, longitude)}
      {hasMap && (
        <>
          {' · '}
          <a href={mapLink(latitude, longitude)} target="_blank" rel="noreferrer">
            Open map
          </a>
        </>
      )}
    </p>
  );
}

// One live card per patient. Each card opens its own feed.
function PatientCard({ patient, lastFall, selected, onSelect, onMonitoringChange }) {
  const { status: live, connected } = useLiveMonitor(patient.id);
  const running = Boolean(live?.running);
  const alerting = live?.fall_state === 'Fall Detected';
  const restKey = live?.rest_state || 'Absent';

  useEffect(() => {
    onMonitoringChange?.(patient.id, running);
  }, [patient.id, running, onMonitoringChange]);

  return (
    <section
      className={`glass cg-card dv2-patient ${selected ? 'dv2-selected' : ''}`}
      onClick={() => onSelect(patient.id)}
    >
      <div className="cg-patient-head">
        <div className="cg-avatar">{initials(patient.full_name)}</div>
        <div>
          <b>{patient.full_name}</b>
          <p className="muted cg-small">{patient.email}</p>
        </div>
      </div>

      <span className="pill">
        <span className={`dot ${alerting ? 'alert' : connected ? '' : 'off'}`} />
        {alerting ? 'Fall alert' : running ? 'Monitoring' : 'Not monitoring'}
      </span>

      <div className="cg-row">
        <span>Current activity</span>
        <span className="dv2-state">
          <Icon name={REST_ICON[restKey] || 'users'} size={15} />
          {REST_LABEL[restKey] || restKey}
        </span>
      </div>
      <div className="cg-row">
        <span>Posture</span>
        <span>{running ? live.posture : '—'}</span>
      </div>
      <div className="cg-row">
        <span>Last fall</span>
        <span className="muted">{lastFall ? formatTime(lastFall.event_at) : 'None'}</span>
      </div>
    </section>
  );
}

export default function CaregiverDashboard() {
  const { user, logout, updateUser } = useAuth();
  const navigate = useNavigate();

  const [patients, setPatients] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [phones, setPhones] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [activity, setActivity] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('all');
  const [activeNav, setActiveNav] = useState('top');
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [note, setNote] = useState('');
  const [displayName, setDisplayName] = useState(user.full_name);
  const [nameInput, setNameInput] = useState(user.full_name);
  const [phone, setPhone] = useState('');
  const [profileSaving, setProfileSaving] = useState('');
  const [profileMsg, setProfileMsg] = useState({ type: '', text: '' });
  const [monitoredMap, setMonitoredMap] = useState({});
  const [language, setLanguage] = useState(() => localStorage.getItem(LANG_KEY) || 'Amharic');
  const [speakOn, setSpeakOn] = useState(() => localStorage.getItem(SPEAK_KEY) !== '0');
  const [testNote, setTestNote] = useState('');

  const seenRequests = useRef(null);

  const loadData = useCallback(async () => {
    try {
      const [list, feed, contacts] = await Promise.all([
        api.getAssignedPatients(),
        api.getCaregiverAlerts(200),
        api.getCaregiverContacts(),
      ]);
      setPatients(list);
      setAlerts(feed);
      setPhones(Object.fromEntries(contacts.map((c) => [c.id, c.phone])));
      setSelectedId((current) =>
        current && list.some((p) => p.id === current) ? current : list[0]?.id ?? null
      );
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadData]);

  useEffect(() => {
    api.getProfile()
      .then((me) => setPhone(me.phone || ''))
      .catch(() => {});
  }, []);

  // Activity for the selected patient
  useEffect(() => {
    if (!selectedId) {
      setActivity(null);
      return undefined;
    }
    let cancelled = false;
    const load = () =>
      api
        .getCaregiverActivity(selectedId, 7)
        .then((data) => {
          if (!cancelled) setActivity(data);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, ACTIVITY_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedId]);

  const falls = useMemo(() => alerts.filter((a) => a.kind === 'fall'), [alerts]);
  const requests = useMemo(
    () => alerts.filter((a) => a.kind === 'assistance' && !a.acknowledged_at),
    [alerts]
  );
  const pendingFall = useMemo(() => falls.find((f) => !f.acknowledged_at) || null, [falls]);

  const lastFallFor = (patientId) => falls.find((f) => f.patient_id === patientId) || null;

  const visibleAlerts = useMemo(() => {
    if (historyFilter === 'falls') return alerts.filter((a) => a.kind === 'fall');
    if (historyFilter === 'requests') return alerts.filter((a) => a.kind === 'assistance');
    if (historyFilter === 'open') return alerts.filter((a) => !a.acknowledged_at);
    return alerts;
  }, [alerts, historyFilter]);

  // Ring until every recent fall and request is acknowledged
  const alarmActive =
    requests.some((r) => isWithinAlarmWindow(r.event_at)) ||
    falls.some((f) => !f.acknowledged_at && isWithinAlarmWindow(f.event_at));

  useRepeatingAlarm(alarmActive);

  // A new request plays the tone once
  useEffect(() => {
    if (seenRequests.current !== null && requests.length > seenRequests.current) {
      playAlertTone();
    }
    seenRequests.current = requests.length;
  }, [requests]);

  const voiceKind = requests.length > 0 ? 'request' : pendingFall ? 'fall' : null;
  const voiceName =
    requests.length > 0
      ? requests[0].patient_name
      : pendingFall
        ? pendingFall.patient_name
        : '';

  const voiceStatus = useVoiceAlert({
    enabled: speakOn,
    language,
    kind: voiceKind,
    name: voiceName,
  });

  const acknowledge = async (item) => {
    setError('');
    try {
      if (item.kind === 'fall') {
        await api.acknowledgeFall(item.id);
      } else {
        await api.acknowledgeAssistance(item.id);
      }
      setNote('');
      setNotice(item.kind === 'fall' ? 'Fall alert acknowledged.' : 'Assistance request acknowledged.');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleMonitoringChange = useCallback((patientId, isRunning) => {
    setMonitoredMap((prev) =>
      prev[patientId] === isRunning ? prev : { ...prev, [patientId]: isRunning }
    );
  }, []);

  const monitoredCount = useMemo(
    () => patients.filter((p) => monitoredMap[p.id]).length,
    [patients, monitoredMap]
  );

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

  const changeLanguage = (e) => {
    setLanguage(e.target.value);
    localStorage.setItem(LANG_KEY, e.target.value);
  };

  const toggleSpeak = () => {
    const next = !speakOn;
    setSpeakOn(next);
    localStorage.setItem(SPEAK_KEY, next ? '1' : '0');
  };

  const testVoice = async () => {
    setTestNote('Playing…');
    const result = await speakAlert(language, 'fall', displayName);
    setTestNote(voiceNote(result, language) || 'Playing a test alert.');
  };

  const exportAlertsCsv = () => {
    downloadCsv(
      'safemotion-caregiver-alerts.csv',
      ['Patient', 'Kind', 'Detail', 'Time', 'Place', 'Status'],
      visibleAlerts.map((a) => [
        a.patient_name,
        a.kind,
        a.kind === 'fall' ? a.detail : 'Help requested',
        formatTime(a.event_at),
        a.place_label || '',
        a.acknowledged_at ? 'Acknowledged' : 'Open',
      ])
    );
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const firstName = displayName.split(' ')[0];
  const openFallsCount = falls.filter((f) => !f.acknowledged_at).length;
  const openAlertsCount = openFallsCount + requests.length;

  const selectedPatient = patients.find((p) => p.id === selectedId) || null;
  const dayMax = Math.max(1, ...((activity?.days || []).map((d) => d.total)));

  return (
    <div className="cg">
      <aside className={`cg-side ${menuOpen ? 'open' : ''}`}>
        <div className="dash-side-head">
          <div className="logo cg-logo">SafeMotion <span>AI</span></div>
          <button
            type="button"
            className="dash-menu-btn"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          >
            <Icon name={menuOpen ? 'x' : 'list'} size={20} />
            {openAlertsCount > 0 && <span className="dash-menu-badge">{openAlertsCount}</span>}
          </button>
        </div>

        <div className="dash-side-drawer">
          <p className="dv2-nav-label">Navigation</p>
          <a
            className={`cg-link ${activeNav === 'top' ? 'on' : ''}`}
            href="#top"
            onClick={() => {
              setActiveNav('top');
              setMenuOpen(false);
            }}
          >
            <Icon name="dashboard" size={18} />
            <span>Overview</span>
          </a>
          <a
            className={`cg-link ${activeNav === 'patients' ? 'on' : ''}`}
            href="#patients"
            onClick={() => {
              setActiveNav('patients');
              setMenuOpen(false);
            }}
          >
            <Icon name="users" size={18} />
            <span>My patients</span>
            {patients.length > 0 && <span className="dv2-link-count">{patients.length}</span>}
          </a>
          <a
            className={`cg-link ${activeNav === 'alerts' ? 'on' : ''}`}
            href="#alerts"
            onClick={() => {
              setActiveNav('alerts');
              setMenuOpen(false);
            }}
          >
            <Icon name="alert" size={18} />
            <span>Alerts</span>
            {openAlertsCount > 0 && <span className="dv2-link-count alert">{openAlertsCount}</span>}
          </a>
          <a
            className={`cg-link ${activeNav === 'activity' ? 'on' : ''}`}
            href="#activity"
            onClick={() => {
              setActiveNav('activity');
              setMenuOpen(false);
            }}
          >
            <Icon name="activity" size={18} />
            <span>Activity</span>
          </a>
          <a
            className={`cg-link ${activeNav === 'history' ? 'on' : ''}`}
            href="#history"
            onClick={() => {
              setActiveNav('history');
              setMenuOpen(false);
            }}
          >
            <Icon name="clock" size={18} />
            <span>Alert history</span>
          </a>
          <a
            className={`cg-link ${activeNav === 'voice' ? 'on' : ''}`}
            href="#voice"
            onClick={() => {
              setActiveNav('voice');
              setMenuOpen(false);
            }}
          >
            <Icon name="bell" size={18} />
            <span>Voice alerts</span>
          </a>
          <a
            className={`cg-link ${activeNav === 'profile' ? 'on' : ''}`}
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
                <span>Caregiver</span>
              </div>
            </div>
            <button
              className="cg-link"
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

      <main className="cg-main" id="top">
        <header className="dv2-header">
          <div>
            <p className="eyebrow">Caregiver</p>
            <h2 className="cg-title">{greeting()}, {firstName}</h2>
            <p className="muted cg-small">Monitor assigned patients and respond to alerts in real time</p>
          </div>
          <div className="dv2-header-actions">
            <span className="pill">
              {patients.length} assigned {patients.length === 1 ? 'patient' : 'patients'}
            </span>
            <ThemeToggle />
          </div>
        </header>

        {error && <p className="dv2-notice err">{error}</p>}
        {notice && <p className="dv2-notice ok">{notice}</p>}

        <div className="dv2-stats">
          <div className="glass dv2-stat">
            <div className="dv2-tile blue"><Icon name="users" size={20} /></div>
            <div>
              <span className="muted cg-small">Assigned patients</span>
              <div className="dv2-stat-value">{patients.length}</div>
            </div>
          </div>
          <div className="glass dv2-stat">
            <div className="dv2-tile amber"><Icon name="activity" size={20} /></div>
            <div>
              <span className="muted cg-small">Being monitored</span>
              <div className="dv2-stat-value">{monitoredCount}</div>
            </div>
          </div>
          <div className="glass dv2-stat">
            <div className="dv2-tile rose"><Icon name="alert" size={20} /></div>
            <div>
              <span className="muted cg-small">Open fall alerts</span>
              <div className="dv2-stat-value">{falls.filter((f) => !f.acknowledged_at).length}</div>
            </div>
          </div>
          <div className="glass dv2-stat">
            <div className="dv2-tile lavender"><Icon name="bell" size={20} /></div>
            <div>
              <span className="muted cg-small">Open help requests</span>
              <div className="dv2-stat-value">{requests.length}</div>
            </div>
          </div>
        </div>

        <AlertBanner language={language} kind={voiceKind} name={voiceName} />

        <div id="alerts">
          {pendingFall ? (
            <div className="cg-alertbar" role="alert">
              <div className="cg-alert-info">
                <span className="dot alert" />
                <div>
                  <b className="cg-alert-title">Possible fall · {pendingFall.patient_name}</b>
                  <p className="muted cg-small">{pendingFall.detail}</p>
                  <LocationLine
                    time={pendingFall.event_at}
                    place={pendingFall.place_label}
                    latitude={pendingFall.latitude}
                    longitude={pendingFall.longitude}
                  />
                </div>
              </div>
              <div className="cg-actions">
                <CallButton phone={phones[pendingFall.patient_id]} />
                <button className="btn btn-sm btn-primary" onClick={() => acknowledge(pendingFall)}>
                  Acknowledge
                </button>
              </div>
            </div>
          ) : (
            <div className="cg-alertbar cg-alertbar-ok">
              <div className="cg-alert-info">
                <span className="dot" />
                <b className="cg-alert-title">No pending fall alerts</b>
              </div>
            </div>
          )}

          {requests.length > 0 && (
            <section className="glass cg-assist" role="alert">
              <h3 style={{ marginBottom: 6 }}>Assistance requested</h3>
              {requests.map((r) => (
                <div className="cg-event" key={`req-${r.id}`}>
                  <div>
                    <span>{r.patient_name} asked for help</span>
                    <LocationLine
                      time={r.event_at}
                      place={r.place_label}
                      latitude={r.latitude}
                      longitude={r.longitude}
                    />
                  </div>
                  <div className="cg-event-right">
                    <CallButton phone={phones[r.patient_id]} />
                    <button className="btn btn-sm btn-primary" onClick={() => acknowledge(r)}>
                      Acknowledge
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>

        <div className="dv2-section-head" id="patients">
          <div>
            <h3>Assigned patients</h3>
            <p>Select a patient card to view their 7-day activity below.</p>
          </div>
          <span className="dv2-badge info">{patients.length} total</span>
        </div>

        <div className="cg-grid3">
          {patients.map((p) => (
            <PatientCard
              key={p.id}
              patient={p}
              lastFall={lastFallFor(p.id)}
              selected={p.id === selectedId}
              onSelect={setSelectedId}
              onMonitoringChange={handleMonitoringChange}
            />
          ))}
          {patients.length === 0 && (
            <p className="muted">No patients assigned yet. Ask an admin to assign you.</p>
          )}
        </div>

        <section className="glass dv2-card" id="activity">
          <div className="dv2-head">
            <h3 className="dv2-title">
              Activity{selectedPatient ? ` · ${selectedPatient.full_name}` : ''}
            </h3>
            {patients.length > 0 && (
              <select
                className="dv2-filter"
                value={selectedId ?? ''}
                onChange={(e) => setSelectedId(Number(e.target.value))}
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>{p.full_name}</option>
                ))}
              </select>
            )}
          </div>

          {!activity || activity.days.length === 0 ? (
            <p className="dv2-empty">
              No activity recorded for this patient in the last 7 days.
            </p>
          ) : (
            <>
              {STATES.map((state) => {
                const total = activity.totals[state] || 0;
                const maxTotal = Math.max(1, ...STATES.map((s) => activity.totals[s] || 0));
                return (
                  <div className="dv2-bar-row" key={state}>
                    <span className="dv2-bar-label">
                      <Icon name={STATE_META[state].icon} size={16} /> {state}
                    </span>
                    <div className="dv2-bar-track">
                      <div
                        className="dv2-bar-fill"
                        style={{ width: `${(total / maxTotal) * 100}%`, background: STATE_META[state].color }}
                      />
                    </div>
                    <b>{formatMinutes(total)} min</b>
                  </div>
                );
              })}

              <div className="dv2-legend" style={{ marginTop: 18 }}>
                {STATES.map((state) => (
                  <span key={state}>
                    <i style={{ background: STATE_META[state].color }} />
                    {state}
                  </span>
                ))}
              </div>

              <div className="dv2-chart">
                {activity.days.map((day) => (
                  <div className="dv2-col" key={day.date} title={`${day.date}: ${formatMinutes(day.total)} min`}>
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
            </>
          )}
        </section>

        <section className="glass dv2-card" id="history">
          <div className="dv2-head">
            <div>
              <h3 className="dv2-title">Alert history</h3>
              <p className="muted cg-small">
                Showing {visibleAlerts.length} of {alerts.length} recorded alert(s)
              </p>
            </div>
            <div className="dv2-header-actions">
              <button className="btn btn-sm" onClick={exportAlertsCsv} disabled={visibleAlerts.length === 0}>
                Export CSV
              </button>
              <select
                className="dv2-filter"
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
              >
                <option value="all">All alerts</option>
                <option value="open">Not acknowledged</option>
                <option value="falls">Falls</option>
                <option value="requests">Help requests</option>
              </select>
            </div>
          </div>

          {visibleAlerts.length === 0 ? (
            <div className="dv2-empty-box">
              <Icon name="shield" size={22} />
              <p>No alerts match this filter.</p>
            </div>
          ) : (
            <div className="dv2-history-list">
              {visibleAlerts.map((a) => (
                <div className="dv2-history-item" key={`${a.kind}-${a.id}`}>
                  <div className="dv2-history-left">
                    <div className={`dv2-tile ${a.acknowledged_at ? 'mint' : 'rose'}`}>
                      <Icon name={a.kind === 'fall' ? 'alert' : 'bell'} size={18} />
                    </div>
                    <div>
                      <b>
                        {a.patient_name} · {a.kind === 'fall' ? a.detail : 'Help requested'}
                      </b>
                      <LocationLine
                        time={a.event_at}
                        place={a.place_label}
                        latitude={a.latitude}
                        longitude={a.longitude}
                      />
                    </div>
                  </div>
                  <div className="cg-event-right">
                    <span className={`dv2-badge ${a.acknowledged_at ? 'ok' : 'alert'}`}>
                      <span className="dv2-status-dot" />
                      {a.acknowledged_at ? 'Acknowledged' : 'Open'}
                    </span>
                    {!a.acknowledged_at && (
                      <button className="btn btn-sm" onClick={() => acknowledge(a)}>
                        Acknowledge
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="dv2-grid-2">
          <section className="glass dv2-card" id="voice" style={{ margin: 0 }}>
            <div className="dv2-head">
              <div>
                <h3 className="dv2-title">Voice alerts</h3>
                <p className="muted cg-small">Spoken notifications when a fall or request arrives</p>
              </div>
              <button className="pill pill-btn" onClick={toggleSpeak}>
                <span className={`dot ${speakOn ? '' : 'off'}`} />
                {speakOn ? 'On' : 'Off'}
              </button>
            </div>

            <div className="field">
              <label htmlFor="voice-language">Language</label>
              <select id="voice-language" value={language} onChange={changeLanguage}>
                {LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>{lang}</option>
                ))}
              </select>
            </div>

            {speakOn && voiceStatus && (
              <p className="muted cg-small" style={{ marginTop: 8 }}>{voiceStatus}</p>
            )}

            <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button className="btn btn-sm" onClick={testVoice}>Test voice</button>
              {testNote && <span className="muted cg-small">{testNote}</span>}
            </div>
          </section>

          <section className="glass dv2-profile-card" id="profile" style={{ margin: 0 }}>
            <div className="dv2-profile-banner" />
            <div className="dv2-profile-body">
              <div className="dv2-avatar-lg">{initials(displayName)}</div>
              <h3 className="dv2-title">{displayName}</h3>
              <p className="muted cg-small" style={{ marginBottom: 12 }}>{user.email}</p>
              <span className="dv2-badge info">
                <span className="dv2-status-dot" /> Caregiver
              </span>

              {profileMsg.text && (
                <p className={`dv2-notice ${profileMsg.type === 'ok' ? 'ok' : 'err'}`} style={{ marginTop: 14, marginBottom: 0 }}>
                  {profileMsg.text}
                </p>
              )}

              <form onSubmit={saveName} className="dv2-form" style={{ marginTop: 16 }}>
                <div className="field">
                  <label htmlFor="cgp-name">Full name</label>
                  <input
                    id="cgp-name"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    required
                  />
                </div>
                <button className="btn btn-sm btn-primary" type="submit" disabled={profileSaving === 'name'}>
                  {profileSaving === 'name' ? 'Saving…' : 'Save name'}
                </button>
              </form>

              <form onSubmit={savePhone} className="dv2-form" style={{ marginTop: 14 }}>
                <div className="field">
                  <label htmlFor="cgp-phone">Your phone number</label>
                  <input
                    id="cgp-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+251 911 234 567"
                  />
                </div>
                <button className="btn btn-sm btn-primary" type="submit" disabled={profileSaving === 'phone'}>
                  {profileSaving === 'phone' ? 'Saving…' : 'Save phone'}
                </button>
              </form>
            </div>
          </section>
        </div>

        {note && <p className="muted cg-small cg-note">{note}</p>}
      </main>
    </div>
  );
}