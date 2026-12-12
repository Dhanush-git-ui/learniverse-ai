import React from 'react';
import { Glyph } from '@/components/brand/Wordmark';

interface LogoProps {
  className?: string;
  iconSize?: string;
  textSize?: string;
}

export const Logo: React.FC<LogoProps> = ({
  className = '',
  iconSize = 'w-7 h-7',
  textSize = 'text-xl sm:text-[22px]',
}) => {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <Glyph className={`${iconSize} flex-shrink-0`} />
      <span className={`font-display ${textSize} font-semibold tracking-[-0.025em] leading-none`}>
        <span className="text-ink-950">Learn</span>
        <span className="text-blue-700">iverse</span>
      </span>
    </div>
  );
};

export default Logo;
