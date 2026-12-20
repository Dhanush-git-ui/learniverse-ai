import { Building2, ClipboardList, FileSpreadsheet, GraduationCap, Layers, PencilRuler, School } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface CreationModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectRoleBased: () => void;
  onSelectCompanyBased?: () => void;
  onSelectAIPowered: () => void;
  onSelectCustom: () => void;
  onSelectWorkbook: () => void;
  onSelectCdcTraining?: () => void;
  onSelectCollegeTest?: () => void;
}

export function CreationModeModal({ isOpen, onClose, onSelectRoleBased, onSelectCompanyBased, onSelectAIPowered, onSelectCustom, onSelectWorkbook, onSelectCdcTraining, onSelectCollegeTest }: CreationModeModalProps) {
  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create assessment</DialogTitle>
          <DialogDescription>Choose a starting point. You’ll review the test before assigning it.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {onSelectCompanyBased && (
            <Button variant="outline" onClick={onSelectCompanyBased} className="col-span-2 h-16 gap-2.5 border-blue-200 bg-blue-50/50 text-blue-900 hover:bg-blue-50">
              <Building2 className="h-5 w-5 text-blue-700" /> Company-Based Patterns
            </Button>
          )}
          {onSelectCdcTraining && (
            <Button variant="outline" onClick={onSelectCdcTraining} className="col-span-2 h-16 gap-2.5 border-blue-200 bg-blue-50/50 text-blue-900 hover:bg-blue-50">
              <GraduationCap className="h-5 w-5 text-blue-700" /> CDC Training
            </Button>
          )}
          {onSelectCollegeTest && (
            <Button variant="outline" onClick={onSelectCollegeTest} className="col-span-2 h-16 gap-2.5 border-amber-200 bg-amber-50/60 text-amber-950 hover:bg-amber-50">
              <School className="h-5 w-5 text-amber-700" /> College test (visiting college, link + roster)
            </Button>
          )}
          <Button variant="outline" onClick={onSelectRoleBased} className="h-20 flex-col gap-2"><Layers className="h-5 w-5" />Role template</Button>
          <Button variant="outline" onClick={onSelectCustom} className="h-20 flex-col gap-2"><PencilRuler className="h-5 w-5" />Blank assessment</Button>
          <Button variant="outline" onClick={onSelectAIPowered} className="h-20 flex-col gap-2"><ClipboardList className="h-5 w-5" />Match a job description</Button>
          <Button variant="outline" onClick={onSelectWorkbook} className="h-20 flex-col gap-2"><FileSpreadsheet className="h-5 w-5" />Import Excel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
