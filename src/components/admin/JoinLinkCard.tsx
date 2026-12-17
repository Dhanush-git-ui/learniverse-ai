import { useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Button } from '@/components/ui/button';
import { trainerTestLink } from '@/utils/trainerTestLink';

/** Link and QR code that the invigilator shares with students: a registration link, or the test link for assigned students. */
export function JoinLinkCard({ testId, title, openRegistration = true }: { testId: string; title: string; openRegistration?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState('');
  const link = new URL(trainerTestLink(testId, openRegistration), window.location.origin).href;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setNote('Link copied.');
    } catch {
      setNote('Could not copy. Select the link and copy it.');
    }
  };

  const download = () => {
    const canvas = frame.current?.querySelector('canvas');
    if (!canvas) return;
    const anchor = document.createElement('a');
    anchor.href = canvas.toDataURL('image/png');
    anchor.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'test'} QR.png`;
    anchor.click();
  };

  return (
    <div className="space-y-3 text-center">
      <div ref={frame} className="mx-auto w-fit rounded-xl border bg-white p-3">
        <QRCodeCanvas value={link} size={640} marginSize={2} style={{ width: 256, height: 256 }}
          aria-label={`QR code for ${title}`} />
      </div>
      <p className="select-all break-all rounded-md bg-muted px-3 py-2 text-sm">{link}</p>
      <div className="flex justify-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={copy}>Copy link</Button>
        <Button type="button" variant="outline" size="sm" onClick={download}>Download QR</Button>
      </div>
      {note && <p role="status" className="text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}
