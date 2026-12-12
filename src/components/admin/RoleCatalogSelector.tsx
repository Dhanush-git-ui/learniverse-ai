import React, { useState } from 'react';
import { ArrowLeft, Check, ArrowRight } from 'lucide-react';
import { RoleTemplate } from '../../types/adminAssessment';
import { ROLE_TEMPLATES } from '../../data/mockAdminData';

interface RoleCatalogSelectorProps {
  onBack: () => void;
  onSelectRole: (role: RoleTemplate) => void;
}

export const RoleCatalogSelector: React.FC<RoleCatalogSelectorProps> = ({
  onBack,
  onSelectRole,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  // Default selected to 'Frontend Developer' matching Screenshot 3
  const [selectedRoleId, setSelectedRoleId] = useState<string>('frontend');

  // Order templates to match Screenshot 3 grid
  const orderedRoles = [
    ROLE_TEMPLATES.find(r => r.id === 'java-dev'),
    ROLE_TEMPLATES.find(r => r.id === 'mern-dev'),
    ROLE_TEMPLATES.find(r => r.id === 'frontend'),
    ROLE_TEMPLATES.find(r => r.id === 'full-stack'),
    ROLE_TEMPLATES.find(r => r.id === 'ase'),
    ROLE_TEMPLATES.find(r => r.id === 'react-dev'),
    ROLE_TEMPLATES.find(r => r.id === 'backend-dev'),
    ROLE_TEMPLATES.find(r => r.id === 'python-dev'),
    ROLE_TEMPLATES.find(r => r.id === 'data-scientist'),
    ROLE_TEMPLATES.find(r => r.id === 'data-analyst'),
    ROLE_TEMPLATES.find(r => r.id === 'data-engineer'),
    ROLE_TEMPLATES.find(r => r.id === 'sql-dev'),
  ].filter(Boolean) as RoleTemplate[];

  const filteredRoles = orderedRoles.filter((role) =>
    role.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const selectedRole = orderedRoles.find((r) => r.id === selectedRoleId) || orderedRoles[0];

  return (
    <div className="w-full max-w-7xl mx-auto px-6 py-8">
      {/* Top Navigation Back */}
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-ink-600 hover:text-blue-700 mb-6 transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Assessments</span>
      </button>

      {/* Title & Description */}
      <div className="mb-6">
        <h1 className="font-display text-3xl font-semibold text-ink-950 tracking-tight">
          Role-Based Assessment
        </h1>
        <p className="text-sm text-ink-600 mt-1.5">
          Select the Job Role. We will create an assessment template you can customize as needed.
        </p>
      </div>

      {/* Search Input */}
      <div className="max-w-2xl mb-8">
        <div className="relative">
          <input
            type="text"
            placeholder="Search By Job Role"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-[44px] px-4 py-2.5 bg-white border border-ink-300 rounded-md text-sm text-ink-950 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 transition-colors"
          />
        </div>
        <p className="text-xs text-ink-600 mt-1.5 pl-1">
          Type at least 3 characters
        </p>
      </div>

      {/* Explore Available Roles Header & Action Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="font-heading text-base font-semibold text-ink-950">
          Explore Available Roles
        </h2>
        {selectedRole && (
          <button
            type="button"
            onClick={() => onSelectRole(selectedRole)}
            className="flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm rounded-md transition-colors cursor-pointer"
          >
            <span>Proceed with {selectedRole.title}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 4-column Grid of Role Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
        {filteredRoles.map((role) => {
          const isSelected = selectedRoleId === role.id;
          return (
            <div
              key={role.id}
              onClick={() => setSelectedRoleId(role.id)}
              onDoubleClick={() => onSelectRole(role)}
              className={`p-5 rounded-lg border cursor-pointer transition-colors select-none bg-white relative flex flex-col justify-between ${
                isSelected
                  ? 'border-blue-700 ring-2 ring-blue-600/20'
                  : 'border-ink-200 hover:border-blue-300 hover:bg-paper-card'
              }`}
            >
              <div>
                <h3 className="font-heading text-sm font-semibold text-ink-950 mb-2">
                  {role.title}
                </h3>
                <div className="text-xs text-ink-600 flex items-center gap-2">
                  <span>Sections: <strong className="font-semibold text-ink-900">{role.sectionsCount}</strong></span>
                  <span className="text-ink-300">|</span>
                  <span>Experience: <strong className="font-semibold text-ink-900">{role.experience}</strong></span>
                </div>
              </div>

              {isSelected && (
                <div className="mt-4 flex items-center justify-between pt-3 border-t border-blue-200 text-xs font-semibold text-blue-700">
                  <span className="flex items-center gap-1">
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                    <span>Selected</span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectRole(role);
                    }}
                    className="hover:underline font-semibold cursor-pointer"
                  >
                    Configure →
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
