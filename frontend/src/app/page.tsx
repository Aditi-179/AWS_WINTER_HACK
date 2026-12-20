import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, Flower2, Users, Armchair, History } from "lucide-react";
import { HallPreview } from "@/components/HallPreview";
import { WeddingGarden } from "@/components/WeddingGarden";
import "./landing.css";

const features = [
  {
    icon: Users,
    title: "Bring families together",
    text: "Upload your guest list, link relatives and tell Baithak who needs a caregiver or guardian at their table.",
  },
  {
    icon: Armchair,
    title: "Make room for everyone",
    text: "Set table sizes, check wheelchair access and see whether everyone fits before you generate a plan.",
  },
  {
    icon: History,
    title: "Review every change",
    text: "Update an RSVP, see who would move and compare the new seating with your last approved plan.",
  },
];

export default function Home() {
  return (
    <div className="app-shell landing" id="top">
      <header className="bar">
        <div className="masthead">
          <Flower2 aria-hidden />
          <span className="brand">Baithak</span>
          <nav aria-label="Main">
            <a href="#features">Features</a>
            <a href="#preview">Hall preview</a>
            <Link href="/events" className="events-link">My Events <ArrowUpRight size={17} aria-hidden /></Link>
          </nav>
        </div>
      </header>
      <main>
        <section className="opening spread" aria-labelledby="hero-title">
          <div>
            <p className="eyebrow">Wedding seating planner</p>
            <h1 id="hero-title">A seat for<br /><em>every guest.</em></h1>
            <p className="intro">Plan your wedding tables around family ties, guest preferences and accessibility needs. Walk through the hall in 3D before you approve the seating.</p>
            <div className="opening-links">
              <Link href="/events" className="start-link">Get started <ArrowRight size={19} aria-hidden /></Link>
              <a href="#preview">See the hall <ArrowDown size={17} aria-hidden /></a>
            </div>
          </div>
          <WeddingGarden />
        </section>
        <section className="spread capabilities" id="features" aria-labelledby="features-title">
          <h2 id="features-title">From guest list to seating plan</h2>
          <div className="feature-list">
            {features.map(({ icon: Icon, title, text }) => (
              <article key={title}>
                <Icon aria-hidden size={28} strokeWidth={1.5} />
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>
        <section className="showcase" id="preview" aria-labelledby="preview-title">
          <div className="spread">
            <HallPreview />
            <div>
              <p className="eyebrow">Hall preview</p>
              <h2 id="preview-title">Explore the hall in 2D and 3D.</h2>
              <p>Check table locations and aisles from above, then switch to 3D for a guest’s view of the stage. Try both views of this sample hall.</p>
              <Link href="/events" className="start-link">Plan your seating <ArrowRight size={18} aria-hidden /></Link>
            </div>
          </div>
        </section>
      </main>
      <footer>
        <div className="spread">
          <span className="brand"><Flower2 aria-hidden /> Baithak</span>
          <p>Events and approved plans are saved in this browser.</p>
          <Link href="/events">My Events <ArrowUpRight size={16} aria-hidden /></Link>
          <a href="#top">Back to top <ArrowUp size={16} aria-hidden /></a>
        </div>
      </footer>
    </div>
  );
}
