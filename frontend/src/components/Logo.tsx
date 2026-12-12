interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export function Logo({ size = 'md', showWordmark = true }: LogoProps) {
  return (
    <span className={'wordmark wordmark-' + size}>
      <img src="/thread.svg" alt="" />
      {showWordmark && 'FindOne'}
    </span>
  );
}
