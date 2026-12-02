import { ClipboardList, FileSpreadsheet, Layers, PencilRuler } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface CreationModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectRoleBased: () => void;
  onSelectAIPowered: () => void;
  onSelectCustom: () => void;
  onSelectWorkbook: () => void;
}

export function CreationModeModal({ isOpen, onClose, onSelectRoleBased, onSelectAIPowered, onSelectCustom, onSelectWorkbook }: CreationModeModalProps) {
  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create assessment</DialogTitle>
          <DialogDescription>Choose a starting point. You’ll review the test before assigning it.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" onClick={onSelectRoleBased} className="h-20 flex-col gap-2"><Layers className="h-5 w-5" />Role template</Button>
          <Button variant="outline" onClick={onSelectCustom} className="h-20 flex-col gap-2"><PencilRuler className="h-5 w-5" />Blank assessment</Button>
          <Button variant="outline" onClick={onSelectAIPowered} className="h-20 flex-col gap-2"><ClipboardList className="h-5 w-5" />Job description template</Button>
          <Button variant="outline" onClick={onSelectWorkbook} className="h-20 flex-col gap-2"><FileSpreadsheet className="h-5 w-5" />Import Excel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
