import React, { useState } from 'react';
import {
  BarChart3,
  Brain,
  Briefcase,
  Calculator,
  Code2,
  Compass,
  Crosshair,
  FileSearch,
  LayoutDashboard,
  Menu,
  MessageSquareCode,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { NavSection } from '../types';

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  group: 'Core' | 'Practice' | 'Campus' | 'Preferences';
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', group: 'Core', icon: LayoutDashboard },
  { id: 'resume', label: 'Resume Analyzer', group: 'Core', icon: FileSearch },
  { id: 'interview', label: 'Mock Interviewer', group: 'Core', icon: MessageSquareCode },
  { id: 'readiness', label: 'Placement Readiness', group: 'Core', icon: BarChart3 },
  { id: 'gap', label: 'Gap Predictor', group: 'Core', icon: Crosshair },
  { id: 'roadmap', label: 'Career Roadmap', group: 'Core', icon: Compass },
  { id: 'adaptive', label: 'Adaptive Learning', group: 'Practice', icon: Brain },
  { id: 'dsa', label: 'Coding & DSA', group: 'Practice', icon: Code2 },
  { id: 'aptitude', label: 'Aptitude Prep', group: 'Practice', icon: Calculator },
  { id: 'portal', label: 'Internship Portal', group: 'Practice', icon: Briefcase },
  { id: 'tpo', label: 'TPO Analytics', group: 'Campus', icon: ShieldCheck },
  { id: 'profile', label: 'Profile & Settings', group: 'Preferences', icon: Settings },
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const { activeNav, setActiveNav, profile, theme, toggleTheme } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const currentItem = NAV_ITEMS.find((i) => i.id === activeNav) ?? NAV_ITEMS[0];
  const initials = (profile?.name || 'ST')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0].toUpperCase())
    .join('');

  const handleSelectNav = (id: NavSection) => {
    setActiveNav(id);
    setMobileMenuOpen(false);
  };

  const renderSidebarLinks = () => (
    <nav aria-label="Primary Workspace Navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {(['Core', 'Practice', 'Campus', 'Preferences'] as const).map((group) => (
        <div key={group}>
          <p className="px-3 mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            {group}
          </p>
          <ul className="space-y-0.5">
            {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-indigo-600/10 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
        <div className="h-16 flex items-center px-6 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleSelectNav('dashboard')}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            PrepMate AI
          </button>
        </div>

        {renderSidebarLinks()}

        <div className="p-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => handleSelectNav('profile')}
            className="w-full flex items-center gap-3 rounded-lg p-1 -m-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs font-semibold text-white">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {profile?.name || 'Student'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {profile?.targetRole || 'Placement Candidate'}
              </p>
            </div>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] flex flex-col bg-white dark:bg-[#0F172A] border-r border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="h-16 flex items-center justify-between px-5 border-b border-slate-200 dark:border-slate-800">
              <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                PrepMate AI
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarLinks()}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Header */}
        <header className="sticky top-0 z-30 h-16 flex items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#0B1120]/90 backdrop-blur-sm">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-500 dark:text-slate-400 whitespace-nowrap">
                PrepMate AI
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {currentItem.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => handleSelectNav('interview')}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0"
            >
              Start Mock Interview
            </button>
          </div>
        </header>

        {/* Viewport Content */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
