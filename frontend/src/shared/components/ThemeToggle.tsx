import { Moon, Sun } from 'lucide-react'
import { useTheme } from '@/shared/theme/theme'
import { Button } from '@/shared/ui/button'

/** Switches between the dark and the light theme. The icon and the name say what a press does. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useTheme()
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <Button variant="ghost" size="icon" className={className} aria-label={label} title={label} onClick={toggleTheme}>
      {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  )
}
