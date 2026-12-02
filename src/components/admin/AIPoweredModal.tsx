import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ROLE_TEMPLATES } from '../../data/mockAdminData';
import type { RoleTemplate } from '../../types/adminAssessment';

function templateFor(description: string): RoleTemplate | undefined {
  const id = /full.?stack|\bmern\b/i.test(description) ? 'full-stack'
    : /front.?end|\breact\b|\bjavascript\b/i.test(description) ? 'frontend'
    : /\bjava\b|spring\s*boot/i.test(description) ? 'java-dev'
    : 'full-stack';
  return ROLE_TEMPLATES.find(role => role.id === id);
}

export function AIPoweredModal({ isOpen, onClose, onGenerate }: {
  isOpen: boolean;
  onClose: () => void;
  onGenerate: (role: RoleTemplate) => void;
}) {
  const [description, setDescription] = useState('');
  const match = templateFor(description);
  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Find a role template</DialogTitle>
          <DialogDescription>Match skills in a job description to an existing Learniverse template.</DialogDescription>
        </DialogHeader>
        <label className="space-y-2 text-sm font-medium">
          Job description
          <Textarea rows={7} maxLength={8000} value={description} onChange={event => setDescription(event.target.value)} />
        </label>
        {description.trim() && match && <p role="status" className="text-sm">Suggested template: <strong>{match.title}</strong></p>}
        <div className="flex justify-end">
          <Button disabled={!description.trim() || !match} onClick={() => { if (match) onGenerate(match); }}>Use this template</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
