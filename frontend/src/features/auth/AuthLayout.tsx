import type { CSSProperties, ReactNode } from 'react';
import { Main, PageTitle, SkipLink } from '../../components/layout/Page';
import { Logo } from '../../components/ui/Logo';
import { ORGANIZATION_COLORS } from '../organizations/organization-color';

/** Folders behind each other. Their tabs show the colors that organizations have in the app. */
function Folders() {
  return (
    <div aria-hidden="true" className="relative mt-auto h-72 overflow-hidden">
      {ORGANIZATION_COLORS.slice(1, 6).map((color, index) => (
        <div
          key={color}
          className="absolute inset-x-0 bottom-0"
          style={{ top: `${index * 3.1}rem`, '--tab': color } as CSSProperties}
        >
          <div
            className="h-8 w-32 rounded-t-lg bg-(--tab)"
            style={{ marginLeft: `${2.5 + index * 4.4}rem` }}
          />
          <div className="h-full bg-(--tab) shadow-[0_-1px_0_rgb(255_255_255/0.18)]" />
        </div>
      ))}
    </div>
  );
}

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
      <SkipLink />
      <div className="flex flex-col px-5 py-6 sm:px-10 lg:px-16 lg:py-10">
        <Logo className="text-pine" />
        <Main className="mx-auto w-full max-w-md py-10 lg:my-auto">
          <PageTitle>{title}</PageTitle>
          {children}
        </Main>
      </div>
      <aside className="hidden flex-col bg-pine text-white lg:flex">
        <div className="max-w-md px-14 pt-24 pb-14">
          <p className="text-[2.125rem] leading-[1.15] font-bold tracking-[-0.02em] text-balance">
            One sign-in for every organization you work with.
          </p>
          <p className="mt-5 text-lg text-white/85">
            Each one keeps its own customers, deals and team. Its color shows you where you are.
          </p>
        </div>
        <Folders />
      </aside>
    </div>
  );
}
