import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { matchTemplates } from '../../utils/roleTemplateMatch';
import type { RoleTemplate } from '../../types/adminAssessment';

export function AIPoweredModal({ isOpen, onClose, onGenerate }: {
  isOpen: boolean;
  onClose: () => void;
  onGenerate: (role: RoleTemplate) => void;
}) {
  const [description, setDescription] = useState('');
  const matches = useMemo(() => matchTemplates(description), [description]);
  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Match a job description</DialogTitle>
          <DialogDescription>Paste the job description. Templates are suggested from the skills it mentions, by keyword.</DialogDescription>
        </DialogHeader>
        <label className="space-y-1 text-sm font-medium">
          Job description
          <Textarea rows={6} maxLength={8000} value={description} onChange={event => setDescription(event.target.value)} />
        </label>
        {description.trim() && (matches.length ? (
          <ul aria-label="Matching templates" className="divide-y rounded-md border text-sm">
            {matches.map(({ role, matched }) => (
              <li key={role.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <strong className="block">{role.title}</strong>
                  <span className="text-xs text-muted-foreground">Mentions {matched.join(', ')}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => onGenerate(role)}>Use {role.title}</Button>
              </li>
            ))}
          </ul>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">No template matches these skills. Start from a role template or a blank assessment instead.</p>
        ))}
      </DialogContent>
    </Dialog>
  );
}
