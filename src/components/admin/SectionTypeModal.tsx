import { Code2, Database, FileText, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { SectionType } from '../../types/adminAssessment';

interface SectionTypeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectType: (type: SectionType) => void;
}

export function SectionTypeModal({ isOpen, onClose, onSelectType }: SectionTypeModalProps) {
  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a section</DialogTitle>
          <DialogDescription>Choose how answers will be evaluated.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" className="h-20 flex-col gap-2" onClick={() => onSelectType('MCQ')}>
            <ListChecks className="h-5 w-5" /> Multiple choice
          </Button>
          <Button variant="outline" className="h-20 flex-col gap-2" onClick={() => onSelectType('Coding')}>
            <Code2 className="h-5 w-5" /> Coding
          </Button>
          <Button variant="outline" className="h-20 flex-col gap-2" onClick={() => onSelectType('SQL')}>
            <Database className="h-5 w-5" /> SQL Query
          </Button>
          <Button variant="outline" className="h-20 flex-col gap-2" onClick={() => onSelectType('Written')}>
            <FileText className="h-5 w-5" /> Written / Essay
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
