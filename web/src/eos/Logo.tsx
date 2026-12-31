import './eos.css';

// El logo de EOS en un solo color: la imagen se carga en Configuración y se usa de silueta. Sin logo, dice «EOS».
export const LogoEos = ({ v }: { v: number | null }) => {
  if (!v) return <>EOS</>;
  const u = `url(/api/eos/logo?v=${v})`;
  return <span className="eq-logo" style={{ maskImage: u, WebkitMaskImage: u }} role="img" aria-label="EOS" />;
};
