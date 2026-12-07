import { useMemo, useState } from 'react';
import { Briefcase, ExternalLink, Info, MapPin, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isValidHttpUrl } from '../utils/scoring';

export function InternshipPortalView() {
  const { internships, profile } = useApp();

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState<'All' | 'Internship' | 'Full-Time Placement'>('All');
  const [skillFilter, setSkillFilter] = useState('');

  const availableRoles = useMemo(() => {
    const set = new Set(internships.map((o) => o.roleCategory));
    return ['All', ...Array.from(set).sort()];
  }, [internships]);

  const userSkillsLower = useMemo(
    () => new Set((profile?.skills || []).map((s) => s.toLowerCase())),
    [profile]
  );

  const filtered = useMemo(() => {
    return internships.filter((item) => {
      if (roleFilter !== 'All' && item.roleCategory !== roleFilter) return false;
      if (typeFilter !== 'All' && item.opportunityType !== typeFilter) return false;
      if (
        skillFilter.trim() &&
        !item.skills.some((s) => s.toLowerCase().includes(skillFilter.trim().toLowerCase()))
      ) {
        return false;
      }
      if (
        search.trim() &&
        !`${item.title} ${item.company} ${item.location} ${item.roleCategory} ${item.skills.join(' ')}`
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [internships, roleFilter, typeFilter, skillFilter, search]);

  return (
    <div className="space-y-6">
      <header className="pb-6 border-b border-slate-200 dark:border-slate-800">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Internship & Placement Portal
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Explore verified university recruiting career portals and sample campus listings filtered by role and skills.
        </p>
      </header>

      <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
        <Info className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <span>
          Listings marked <strong className="text-slate-900 dark:text-slate-200">Verified Career Portal</strong> link directly to official company student/university recruiting pages. Development preview entries are explicitly marked <strong className="text-slate-900 dark:text-slate-200">Sample Development Listing</strong>.
        </span>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company, role, location..."
            aria-label="Search opportunities"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] pl-9 pr-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />
        </div>

        <select
          aria-label="Filter by role category"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        >
          {availableRoles.map((r) => (
            <option key={r} value={r}>
              {r === 'All' ? 'All Roles' : r}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by opportunity type"
          value={typeFilter}
          onChange={(e) =>
            setTypeFilter(e.target.value as 'All' | 'Internship' | 'Full-Time Placement')
          }
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="All">Internships & Placements</option>
          <option value="Internship">Internships Only</option>
          <option value="Full-Time Placement">Full-Time Placements</option>
        </select>

        <input
          type="text"
          value={skillFilter}
          onChange={(e) => setSkillFilter(e.target.value)}
          placeholder="Filter by skill (e.g., React, Python)"
          aria-label="Filter by required skill"
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
        />
      </div>

      {/* Opportunities Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-12 text-center">
          <Briefcase className="h-8 w-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            No matching opportunities found
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Try clearing your skill or role filter to view all verified student career portals.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filtered.map((item) => {
            const matchedCount = item.skills.filter((s) =>
              userSkillsLower.has(s.toLowerCase())
            ).length;
            const safeUrl = isValidHttpUrl(item.applyUrl) ? item.applyUrl : null;

            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                        {item.company} · {item.opportunityType} · {item.sourceType}
                      </p>
                      <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </h2>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {item.location}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.roleCategory}</span>
                    {matchedCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          {matchedCount}/{item.skills.length} skills matched
                        </span>
                      </>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.description}
                  </p>

                  <div className="text-xs space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <p className="text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Eligibility: </span>
                      {item.eligibility}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Required Skills: </span>
                      {item.skills.join(' · ')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end pt-2">
                  {safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors whitespace-nowrap"
                    >
                      Visit Official Portal
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : (
                    <span className="text-xs text-slate-400">Application link unavailable</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
