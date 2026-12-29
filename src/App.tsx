import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { InvitePopup } from './components/InvitePopup'
import { useAuth } from './lib/auth'
import { authLink } from './lib/supabase'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { GroupPage } from './pages/GroupPage'
import { ImportPage } from './pages/ImportPage'
import { JoinPage } from './pages/JoinPage'
import { LoginPage } from './pages/LoginPage'
import { SetPasswordPage } from './pages/SetPasswordPage'
import { SettingsPage } from './pages/SettingsPage'
import { TripEditorPage } from './pages/TripEditorPage'
import { TripsPage } from './pages/TripsPage'

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth()
  if (loading) return null
  if (!session) return <Navigate to="/login" replace />
  // Opened from an invite or reset mail on some other page: set the password first.
  if (authLink.needsPassword) return <Navigate to="/set-password" replace />
  return (
    <>
      {children}
      <InvitePopup />
    </>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/set-password" element={<SetPasswordPage />} />
        <Route path="/" element={<RequireAuth><TripsPage /></RequireAuth>} />
        <Route path="/group" element={<RequireAuth><GroupPage /></RequireAuth>} />
        <Route path="/settings" element={<RequireAuth><SettingsPage /></RequireAuth>} />
        <Route path="/trips/:tripId" element={<RequireAuth><TripEditorPage /></RequireAuth>} />
        <Route path="/trips/:tripId/import" element={<RequireAuth><ImportPage /></RequireAuth>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
