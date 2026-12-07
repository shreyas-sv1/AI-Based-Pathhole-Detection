import React, { lazy, Suspense, useState, useEffect, useCallback } from 'react'
import { getPotholes, loginAdmin, setAuthToken } from './api.js'
const Overview = lazy(() => import('./components/Overview.jsx'))
const MapView = lazy(() => import('./components/MapView.jsx'))
const DetectionStudio = lazy(() => import('./components/DetectionStudio.jsx'))
const MaintenanceTable = lazy(() => import('./components/MaintenanceTable.jsx'))

const SunIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm0 15a5 5 0 100-10 5 5 0 000 10zm7.071-12.071a1 1 0 010 1.414l-.707.707a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 0zM21 11a1 1 0 110 2h-1a1 1 0 110-2h1zM17.657 17.657a1 1 0 01-1.414 0l-.707-.707a1 1 0 011.414-1.414l.707.707a1 1 0 010 1.414zM12 20a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM6.343 17.657a1 1 0 010-1.414l.707-.707a1 1 0 011.414 1.414l-.707.707a1 1 0 01-1.414 0zM4 11a1 1 0 110 2H3a1 1 0 110-2h1zM6.343 6.343a1 1 0 011.414 0l.707.707A1 1 0 117.05 8.464l-.707-.707a1 1 0 010-1.414z"/>
  </svg>
)

const MoonIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
    <path d="M21 12.79A9 9 0 1111.21 3a7 7 0 009.79 9.79z"/>
  </svg>
)

const RoadIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-cyan-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 17l3-10h12l3 10"/>
    <path d="M12 7v10"/>
    <path d="M8 17l1-3"/>
    <path d="M16 17l-1-3"/>
  </svg>
)

const TABS = ['Overview', 'Map', 'Detection Studio', 'Maintenance Table']

export default function App() {
  const [darkMode, setDarkMode] = useState(() => {
    const savedTheme = window.localStorage.getItem('smartroad-theme')
    return savedTheme ? savedTheme === 'dark' : true
  })
  const [activeTab, setActiveTab] = useState('Overview')
  const [potholes, setPotholes] = useState([])
  const [pageInfo, setPageInfo] = useState({ page: 1, limit: 100, total: 0, totalPages: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [highlightedPothole, setHighlightedPothole] = useState(null)
  const [adminToken, setAdminToken] = useState(null)
  const [adminKey, setAdminKey] = useState('')
  const [authError, setAuthError] = useState('')

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
    window.localStorage.setItem('smartroad-theme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  const applyPotholeResult = useCallback((result) => {
    if (Array.isArray(result)) {
      setPotholes(result)
      setPageInfo({ page: 1, limit: result.length, total: result.length, totalPages: 1 })
    } else {
      setPotholes(result.data)
      setPageInfo({
        page: result.page,
        limit: result.limit,
        total: result.total,
        totalPages: result.totalPages,
      })
    }
  }, [])

  const loadPotholes = useCallback((page = 1) => getPotholes({ page, limit: 100 }), [])

  const fetchPotholes = useCallback(async (page = 1) => {
    try {
      applyPotholeResult(await loadPotholes(page))
      setError(null)
    } catch (err) {
      setError('Failed to fetch pothole data. Make sure the server is running.')
      console.error(err)
    } finally {
      setLoading(false)
    }
  }, [applyPotholeResult, loadPotholes])

  useEffect(() => {
    let active = true
    const refresh = () => {
      loadPotholes(pageInfo.page)
        .then(result => {
          if (active) {
            applyPotholeResult(result)
            setError(null)
          }
        })
        .catch(err => {
          if (active) {
            setError('Failed to fetch pothole data. Make sure the server is running.')
            console.error(err)
          }
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    }
    refresh()
    const interval = setInterval(refresh, 30000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [applyPotholeResult, loadPotholes, pageInfo.page])

  const handleViewOnMap = (pothole) => {
    setHighlightedPothole(pothole)
    setActiveTab('Map')
  }

  const handleLogin = async (event) => {
    event.preventDefault()
    setAuthError('')
    try {
      const result = await loginAdmin(adminKey)
      setAdminToken(result.token)
      setAuthToken(result.token, () => {
        setAdminToken(null)
        setAuthError('Your admin session expired. Please sign in again.')
      })
      setAdminKey('')
    } catch (loginError) {
      setAuthError(loginError.response?.data?.error || 'Admin sign-in failed.')
    }
  }

  const handleLogout = () => {
    setAuthToken(null)
    setAdminToken(null)
    setAuthError('')
  }

  return (
    <div className={`app-shell min-h-screen ${darkMode ? 'bg-gray-950 text-gray-100' : 'bg-slate-100 text-slate-900'} transition-colors duration-300`}>
      {/* Navbar */}
      <nav className={`app-navbar ${darkMode ? 'bg-gray-900/95 border-gray-800' : 'bg-white/95 border-slate-200'} border-b sticky top-0 z-[1000] backdrop-blur`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="app-navbar-row flex items-center justify-between min-h-16">
            <div className="brand flex items-center gap-3">
              <RoadIcon />
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-bold text-cyan-400 leading-tight">SmartRoad Monitor</h1>
                <p className={`hidden sm:block text-xs ${darkMode ? 'text-gray-400' : 'text-slate-500'}`}>AI Pothole Detection System</p>
              </div>
            </div>

            <div className="hidden md:flex items-center gap-1">
              {TABS.map(tab => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
                    activeTab === tab
                      ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20'
                      : darkMode
                        ? 'text-gray-400 hover:text-gray-100 hover:bg-gray-700'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="nav-actions flex items-center gap-2">
              {adminToken ? (
                <button
                  onClick={handleLogout}
                  className={`px-3 py-2 rounded-lg text-xs font-medium ${darkMode ? 'bg-gray-800 hover:bg-gray-700 text-gray-200' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'}`}
                >
                  Logout
                </button>
              ) : (
                <form onSubmit={handleLogin} className="admin-login flex items-center gap-1">
                  <input
                    type="password"
                    autoComplete="current-password"
                    aria-label="Admin key"
                    placeholder="Admin key"
                    value={adminKey}
                    onChange={event => setAdminKey(event.target.value)}
                    className={`w-28 sm:w-36 px-2 py-2 rounded-lg text-xs border ${darkMode ? 'bg-gray-700 border-gray-600 text-gray-100' : 'bg-white border-gray-300 text-gray-900'}`}
                  />
                  <button
                    type="submit"
                    disabled={!adminKey}
                    className="px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
                  >
                    Admin login
                  </button>
                </form>
              )}
              <button
                onClick={() => fetchPotholes(pageInfo.page)}
                aria-label="Refresh data"
                className={`icon-button p-2 rounded-lg text-sm ${darkMode ? 'bg-gray-800 hover:bg-gray-700 text-gray-300' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'} transition-colors`}
                title="Refresh data"
              >
                &#8635;
              </button>
              <button
                onClick={() => setDarkMode(!darkMode)}
                aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
                className={`icon-button p-2 rounded-lg ${darkMode ? 'bg-gray-800 hover:bg-gray-700 text-yellow-300' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'} transition-colors`}
                title="Toggle theme"
              >
                {darkMode ? <SunIcon /> : <MoonIcon />}
              </button>
            </div>
          </div>

          <div className="flex md:hidden gap-1 pb-2 overflow-x-auto">
            {TABS.map(tab => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                  activeTab === tab
                    ? 'bg-blue-600 text-white'
                    : darkMode
                      ? 'text-gray-400 hover:text-gray-100 hover:bg-gray-700'
                      : 'text-gray-600 hover:bg-gray-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </nav>

      {loading && (
        <div className="bg-blue-600/20 border-b border-blue-500/30 text-blue-400 text-xs text-center py-1">
          Loading data...
        </div>
      )}
      {error && (
        <div className="bg-red-600/20 border-b border-red-500/30 text-red-400 text-xs text-center py-1">
          {error}
        </div>
      )}
      {authError && (
        <div role="alert" className="bg-amber-600/20 border-b border-amber-500/30 text-amber-400 text-xs text-center py-1">
          {authError}
        </div>
      )}

      <main className="app-main max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
        <Suspense fallback={<div className="component-loading" role="status">Loading workspace…</div>}>
          {activeTab === 'Overview' && (
            <Overview potholes={potholes} darkMode={darkMode} />
          )}
          {activeTab === 'Map' && (
            <MapView
              potholes={potholes}
              darkMode={darkMode}
              highlightedPothole={highlightedPothole}
              onStatusUpdate={() => fetchPotholes(pageInfo.page)}
              isAdmin={Boolean(adminToken)}
              onActionError={setAuthError}
              pageInfo={pageInfo}
              onPageChange={page => setPageInfo(current => ({ ...current, page }))}
            />
          )}
          {activeTab === 'Detection Studio' && (
            <DetectionStudio darkMode={darkMode} onNewReport={fetchPotholes} />
          )}
          {activeTab === 'Maintenance Table' && (
            <MaintenanceTable
              potholes={potholes}
              darkMode={darkMode}
              onUpdate={() => fetchPotholes(pageInfo.page)}
              onViewOnMap={handleViewOnMap}
              isAdmin={Boolean(adminToken)}
              onActionError={setAuthError}
              pageInfo={pageInfo}
              onPageChange={page => setPageInfo(current => ({ ...current, page }))}
            />
          )}
        </Suspense>
      </main>
    </div>
  )
}
