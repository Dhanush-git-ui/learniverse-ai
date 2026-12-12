import React from 'react';
import { GitBranch } from 'lucide-react';

export interface GenealogyData {
  core_concept: string;
  missing_prereq: string;
  link: string;
  micro_lesson: string;
}

interface Props {
  data: GenealogyData;
}

export default function GenealogyCard({ data }: Props) {
  return (
    <div className="rounded-lg border border-redpen-300 bg-redpen-50 p-4 animate-fade-in">
      <div className="flex items-center gap-2 mb-2.5">
        <GitBranch className="w-4 h-4 text-redpen-700" aria-hidden="true" />
        <h3 className="font-heading text-sm font-semibold text-redpen-800">Wrong-Answer Genealogy</h3>
      </div>
      <div className="space-y-2 text-sm">
        <div>
          <span className="font-semibold text-redpen-700">Concept tested:</span>{' '}
          <span className="text-ink-900">{data.core_concept}</span>
        </div>
        <div>
          <span className="font-semibold text-redpen-700">Likely missing prerequisite:</span>{' '}
          <span className="font-semibold text-redpen-800">{data.missing_prereq || 'Review prerequisite fundamentals'}</span>
        </div>
        <div>
          <span className="font-semibold text-redpen-700">Why it failed:</span>{' '}
          <span className="text-ink-700">{data.link}</span>
        </div>
        <div className="bg-white border border-redpen-200 rounded-md p-3 mt-1">
          <span className="font-semibold text-redpen-700 text-xs">Micro-lesson</span>
          <p className="text-ink-900 mt-1 leading-relaxed">{data.micro_lesson}</p>
        </div>
      </div>
    </div>
  );
}
