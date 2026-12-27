import React, { useEffect, useState } from 'react';
import { Check, Copy, LogOut, Terminal, X } from 'lucide-react';
import { api } from '../api';
import type { Diet, UserProfile } from '../types';

const ALLERGEN_OPTIONS = ['peanut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'tree_nut'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];

interface Props {
  user: UserProfile;
  onClose: () => void;
  onUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}

export const ProfileModal: React.FC<Props> = ({ user, onClose, onUpdated, onLogout }) => {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [mcpConfig, setMcpConfig] = useState<{ endpoint: string; bearerToken: string; cursorConfig: unknown } | null>(
    null
  );
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    void api.getMcpConfig().then(setMcpConfig).catch(() => {});
  }, []);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    try {
      const res = await api.updateProfile({ name, city, address, diet, allergens, budget });
      onUpdated(res.user);
      setSavedMsg('Profile saved! Guardrails updated immediately.');
    } finally {
      setSaving(false);
    }
  };

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-[#EAE3DA] shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white border-b border-[#EAE3DA] px-6 py-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl font-semibold">Profile & MCP Access</h2>
            <p className="text-xs text-[#6B645C]">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F5EFE8] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm focus:outline-none focus:border-[#FF5200]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Default Budget (₹)</label>
              <input
                type="number"
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="w-full rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm focus:outline-none focus:border-[#FF5200]"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#FF5200]"
              >
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-semibold mb-1">Delivery Address</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-[#DFD6CA] px-3 py-2 text-sm focus:outline-none focus:border-[#FF5200]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Diet (enforced in code)</label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['veg', 'jain', 'eggetarian', 'nonveg'] as Diet[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`py-1.5 rounded-lg text-xs font-semibold border cursor-pointer capitalize ${
                    diet === d
                      ? 'bg-[#EBF7F2] border-[#0F8A5F] text-[#0F8A5F]'
                      : 'border-[#DFD6CA] text-[#6B645C]'
                  }`}
                >
                  {d === 'nonveg' ? 'Non-veg' : d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Allergens (hard-blocked)</label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGEN_OPTIONS.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => toggleAllergen(a)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer capitalize ${
                    allergens.includes(a)
                      ? 'bg-[#FDEEEE] border-[#C9362C] text-[#C9362C]'
                      : 'border-[#DFD6CA] text-[#6B645C]'
                  }`}
                >
                  {a.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          {savedMsg && (
            <div className="rounded-xl bg-[#EBF7F2] border border-[#B7E4D1] px-3 py-2 text-xs text-[#0F8A5F] font-medium">
              {savedMsg}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-2.5 rounded-xl bg-[#FF5200] hover:bg-[#E04700] text-white font-semibold text-sm cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save Preferences'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2.5 rounded-xl border border-[#DFD6CA] hover:bg-[#F5EFE8] text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Log out
            </button>
          </div>
        </form>

        {mcpConfig && (
          <div className="border-t border-[#EAE3DA] bg-[#FAF6F0] p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Terminal className="w-4 h-4 text-[#FF5200]" />
              Connect External MCP Client (Cursor / Claude / Inspector)
            </div>
            <p className="text-xs text-[#6B645C]">
              Paste this config into Cursor or MCP Inspector to order with your live Twiggy profile.
            </p>
            <div className="relative">
              <pre className="font-mono text-[11px] bg-[#181614] text-[#F4ECE1] p-3.5 rounded-xl overflow-x-auto">
                {JSON.stringify(mcpConfig.cursorConfig, null, 2)}
              </pre>
              <button
                type="button"
                onClick={() => copyText('cfg', JSON.stringify(mcpConfig.cursorConfig, null, 2))}
                className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/15 hover:bg-white/25 text-white text-[10px] font-medium cursor-pointer"
              >
                {copied === 'cfg' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copied === 'cfg' ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[#6B645C] truncate">{mcpConfig.endpoint}</span>
              <button
                type="button"
                onClick={() => copyText('tok', mcpConfig.bearerToken)}
                className="text-[#FF5200] font-semibold hover:underline shrink-0 cursor-pointer"
              >
                {copied === 'tok' ? 'Token copied!' : 'Copy Bearer Token'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

