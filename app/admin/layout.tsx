import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background">
      <Sidebar />
      <div className="ml-64">
        <Header />
        <main className="pt-24 pb-8 px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
