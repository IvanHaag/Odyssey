import { useLocation, useNavigate } from 'react-router-dom'

/** Back to the page this one was opened from, or to the trips when it was opened directly. */
export function useGoBack() {
  const navigate = useNavigate()
  const { key } = useLocation()
  return () => (key === 'default' ? navigate('/', { replace: true }) : navigate(-1))
}
