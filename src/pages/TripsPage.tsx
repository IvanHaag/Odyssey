import { useTranslation } from 'react-i18next'
import Map, { NavigationControl, ScaleControl } from 'react-map-gl/maplibre'
import { LanguageToggle } from '../components/LanguageToggle'
import { supabase } from '../lib/supabase'

export const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty'

export function TripsPage() {
  const { t } = useTranslation()
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b bg-white px-4 py-2">
        <h1 className="text-lg font-semibold">{t('app.name')}</h1>
        <div className="flex items-center gap-3">
          <LanguageToggle />
          <button className="text-sm text-slate-600 hover:underline" onClick={() => void supabase.auth.signOut()}>
            {t('nav.signOut')}
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="w-80 overflow-y-auto border-r bg-white p-4">
          <h2 className="mb-2 font-medium">{t('trips.title')}</h2>
          <p className="text-sm text-slate-500">{t('trips.empty')}</p>
        </aside>
        <div className="flex-1">
          <Map initialViewState={{ longitude: -3.7, latitude: 40.4, zoom: 5.5 }} mapStyle={MAP_STYLE}>
            <NavigationControl position="top-right" />
            <ScaleControl position="bottom-left" />
          </Map>
        </div>
      </div>
    </div>
  )
}
