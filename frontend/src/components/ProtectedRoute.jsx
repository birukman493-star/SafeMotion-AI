import { Navigate } from 'react-router-dom';
import { useAuth, ROLE_HOME } from '../context/AuthContext';

export default function ProtectedRoute({ role, children }) {
  const { user, loading } = useAuth();

  if (loading) return <div className="center-note">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;

  // Logged in with a different role: send them to their own dashboard
  if (user.role !== role) return <Navigate to={ROLE_HOME[user.role] || '/'} replace />;

  return children;
}