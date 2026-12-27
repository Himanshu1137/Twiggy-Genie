import React, { useState } from 'react';
import { ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react';
import { api, setStoredToken } from '../api';
import type { Diet, UserProfile } from '../types';

const ALLERGEN_OPTIONS = [
  { id: 'peanut', label: 'Peanut' },
  { id: 'dairy', label: 'Dairy' },
  { id: 'gluten', label: 'Gluten' },
  { id: 'soy', label: 'Soy' },
  { id: 'egg', label: 'Egg' },
  { id: 'shellfish', label: 'Shellfish' },
  { id: 'tree_nut', label: 'Tree Nut' },
];

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

interface Props {
  onAuthed: (user: UserProfile) => void;
}

export const AuthView: React.FC<Props> = ({ onAuthed }) => {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.app');
  const [password, setPassword] = useState('twiggy123');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const toggleAllergen = (id: string) => {
    setAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name: name || email.split('@')[0],
              city,
              address,
              diet,
              allergens,
              budget,
            });
      setStoredToken(res.token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoLogin = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await api.login('demo@twiggy.app', 'twiggy123');
      setStoredToken(res.token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FBF8F4] flex flex-col lg:flex-row">
      {/* Left editorial panel */}
      <div className="lg:w-[48%] bg-[#181614] text-[#FBF8F4] p-8 lg:p-14 flex flex-col justify-between relative overflow-hidden">
        <div
          className="absolute -top-28 -right-28 w-80 h-80 rounded-full opacity-20 blur-3xl pointer-events-none"
          style={{ background: '#FF5200' }}
        />
        <div>
          <div className="inline-flex items-center gap-2.5 mb-12">
            <div className="w-10 h-10 rounded-xl bg-[#FF5200] flex items-center justify-center">
              <UtensilsCrossed className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-display text-2xl font-bold tracking-tight">Twiggy</span>
              <span className="ml-2 text-xs font-semibold uppercase tracking-widest text-[#FF8A4C]">
                Genie
              </span>
            </div>
          </div>

          <h1 className="font-display text-4xl lg:text-5xl leading-[1.1] font-semibold mb-5">
            Order food from any AI assistant, safely over MCP.
          </h1>
          <p className="text-[#BDB4AA] text-base lg:text-lg leading-relaxed max-w-md mb-10">
            120 restaurants and 3,000 dishes across 6 Indian cities — protected by code-level
            allergen, diet, confirmation, and prompt-injection guardrails.
          </p>

          <div className="space-y-4 max-w-sm">
            {[
              {
                icon: ShieldCheck,
                title: 'Hard guardrails in code',
                desc: 'Allergens, diet rules, closed kitchens, and >₹2,000 orders are enforced server-side.',
              },
              {
                icon: Sparkles,
                title: 'Streaming Genie + Remote MCP',
                desc: 'Connect Claude Desktop, Cursor, or MCP Inspector directly to /mcp with your token.',
              },
            ].map((item) => (
              <div key={item.title} className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                  <item.icon className="w-4 h-4 text-[#FF8A4C]" />
                </div>
                <div>
                  <div className="font-semibold text-sm text-white">{item.title}</div>
                  <div className="text-xs text-[#A59B90] leading-relaxed">{item.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-white/10 flex items-center justify-between text-xs text-[#9C9286]">
          <span>Bengaluru · Mumbai · Delhi · Hyderabad · Chennai · Pune</span>
          <span className="font-mono text-[#FF8A4C]">/mcp</span>
        </div>
      </div>

      {/* Right form panel */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md bg-white border border-[#EAE3DA] rounded-2xl p-7 shadow-sm">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F5EFE8] mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                mode === 'login' ? 'bg-white text-[#181614] shadow-xs' : 'text-[#6B645C]'
              }`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
                if (email === 'demo@twiggy.app') {
                  setEmail('');
                  setPassword('');
                }
              }}
              className={`flex-1 py-2 text-sm font-semibold rounded-lg transition-all cursor-pointer ${
                mode === 'signup' ? 'bg-white text-[#181614] shadow-xs' : 'text-[#6B645C]'
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs font-semibold text-[#3C3630] mb-1">Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Riya Verma"
                  className="w-full rounded-xl border border-[#DFD6CA] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#FF5200]"
                  required
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#3C3630] mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-[#DFD6CA] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#FF5200]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#3C3630] mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full rounded-xl border border-[#DFD6CA] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#FF5200]"
                required
              />
            </div>

            {mode === 'signup' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#3C3630] mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-[#DFD6CA] px-3 py-2.5 text-sm bg-white focus:outline-none focus:border-[#FF5200]"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#3C3630] mb-1">
                      Budget (₹)
                    </label>
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#DFD6CA] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#FF5200]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#3C3630] mb-1">
                    Delivery address
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={`Flat 4B, Indiranagar, ${city}`}
                    className="w-full rounded-xl border border-[#DFD6CA] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#FF5200]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#3C3630] mb-1.5">Diet</label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(['veg', 'jain', 'eggetarian', 'nonveg'] as Diet[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDiet(d)}
                        className={`py-1.5 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer capitalize ${
                          diet === d
                            ? 'bg-[#EBF7F2] border-[#0F8A5F] text-[#0F8A5F]'
                            : 'bg-white border-[#DFD6CA] text-[#6B645C]'
                        }`}
                      >
                        {d === 'nonveg' ? 'Non-veg' : d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#3C3630] mb-1.5">
                    Allergens (hard-blocked in code)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGEN_OPTIONS.map((a) => {
                      const active = allergens.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleAllergen(a.id)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#FDEEEE] border-[#C9362C] text-[#C9362C]'
                              : 'bg-white border-[#DFD6CA] text-[#6B645C]'
                          }`}
                        >
                          {a.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl bg-[#FDEEEE] border border-[#F2C3C0] px-3.5 py-2.5 text-xs text-[#C9362C] font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3 rounded-xl bg-[#FF5200] hover:bg-[#E04700] text-white font-semibold text-sm transition-colors disabled:opacity-60 cursor-pointer"
            >
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in to Genie' : 'Create account'}
            </button>
          </form>

          <div className="mt-5 pt-5 border-t border-[#EAE3DA]">
            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-[#FFF1EA] hover:bg-[#FFE3D5] text-[#C83D00] font-semibold text-xs transition-colors cursor-pointer"
            >
              Try Demo Account (Aarav · Veg · No Peanut · Bengaluru)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

