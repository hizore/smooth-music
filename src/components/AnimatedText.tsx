import { Fragment, type CSSProperties } from 'react';
import { classNames } from '../lib/utils';

interface WordTextProps {
  text: string;
  step?: number;
  className?: string;
  maxWords?: number;
}

/**
 * Splits text strictly by words. Real space text nodes sit between inline-block word spans,
 * so words animate one by one and lines wrap only at word boundaries — never mid-word.
 * `key={trimmed}` remounts the word spans when the phrase changes, replaying the animation.
 * Animation fill mode is `backwards`, so completed words keep no transform layer.
 */
export function WordText({ text, step = 32, className, maxWords = 80 }: WordTextProps) {
  const trimmed = (text || '').trim();
  if (!trimmed) return <span className={classNames('word-text', className)}>{text}</span>;
  const words = trimmed.split(/\s+/);
  const animatedCount = Math.min(words.length, Math.max(0, maxWords));
  return (
    <span key={trimmed} className={classNames('word-text', className)}>
      {words.map((word, index) => index < animatedCount ? (
        <Fragment key={`${index}-${word}`}>
          {index > 0 ? ' ' : null}
          <span className="anim-word" style={{ animationDelay: `${Math.min(index * step, 1100)}ms` } as CSSProperties}>{word}</span>
        </Fragment>
      ) : (
        <Fragment key={`${index}-plain`}>{index > 0 ? ' ' : null}{word}</Fragment>
      ))}
    </span>
  );
}
