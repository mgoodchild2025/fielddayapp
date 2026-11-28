import { PageTransition } from '@/components/layout/page-transition'

// Page-to-page fade (see PageTransition). A template, not the layout: the tab
// bar the layout mounts stays outside it and never fades.
export default function Template({ children }: { children: React.ReactNode }) {
  return <PageTransition>{children}</PageTransition>
}
