import { Fragment, useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  createStimConcentration, deleteStimConcentration, formatStimNumber, updateStimConcentration,
  useStimConcentrations, type StimConcentration,
} from "@/lib/stim-concentrations";

type Draft = { percent: string; doseMl: string; ratio: string };
const EMPTY: Draft = { percent: "", doseMl: "", ratio: "" };

const parseNum = (s: string) => {
  const n = parseFloat(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
};

/** Cadastro da tabela de concentração de estimulação (Concentração · Dosagem · Relação). */
export function StimConcentrationsDialog({
  companyId, open, onOpenChange, onChanged,
}: {
  companyId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChanged?: () => void;
}) {
  const { items, loading, reload } = useStimConcentrations(open ? companyId : null);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);

  function startEdit(c: StimConcentration) {
    setEditingId(c.id);
    setDraft({ percent: formatStimNumber(c.percent), doseMl: formatStimNumber(c.doseMl), ratio: c.ratio });
  }
  function startNew() { setEditingId("new"); setDraft(EMPTY); }
  function cancel() { setEditingId(null); setDraft(EMPTY); }

  async function save() {
    const percent = parseNum(draft.percent);
    const doseMl = parseNum(draft.doseMl);
    const ratio = draft.ratio.trim();
    if (!Number.isFinite(percent) || !Number.isFinite(doseMl) || !ratio) {
      toast.error("Preencha concentração, dosagem e relação");
      return;
    }
    setSaving(true);
    try {
      if (editingId === "new") await createStimConcentration(companyId, { percent, doseMl, ratio });
      else if (editingId) await updateStimConcentration(editingId, { percent, doseMl, ratio });
      toast.success("Concentração salva");
      cancel();
      await reload();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  async function remove(c: StimConcentration) {
    if (!window.confirm(`Excluir a concentração ${formatStimNumber(c.percent)}% (${c.ratio})?`)) return;
    try {
      await deleteStimConcentration(c.id);
      toast.success("Concentração excluída");
      await reload();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao excluir");
    }
  }

  const editRow = (
    <TableRow>
      <TableCell><Input inputMode="decimal" value={draft.percent} onChange={(e) => setDraft({ ...draft, percent: e.target.value })} placeholder="1,0" className="h-8 text-center" /></TableCell>
      <TableCell><Input inputMode="decimal" value={draft.doseMl} onChange={(e) => setDraft({ ...draft, doseMl: e.target.value })} placeholder="13,9" className="h-8 text-center" /></TableCell>
      <TableCell><Input value={draft.ratio} onChange={(e) => setDraft({ ...draft, ratio: e.target.value })} placeholder="9/1" className="h-8 text-center" /></TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-1">
          <Button size="icon" variant="ghost" disabled={saving} onClick={save}><Check className="h-4 w-4 text-primary" /></Button>
          <Button size="icon" variant="ghost" onClick={cancel}><X className="h-4 w-4" /></Button>
        </div>
      </TableCell>
    </TableRow>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) cancel(); onOpenChange(o); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Tabela de concentração</DialogTitle>
          <DialogDescription>
            Opções exibidas ao agendar ou registrar uma estimulação (painel, consultor e app de campo).
          </DialogDescription>
        </DialogHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-center">Concentração (%)</TableHead>
              <TableHead className="text-center">Dosagem (mL)</TableHead>
              <TableHead className="text-center">Relação</TableHead>
              <TableHead className="w-24 text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center text-sm text-muted-foreground">Carregando…</TableCell></TableRow>
            ) : items.map((c) => editingId === c.id ? <Fragment key={c.id}>{editRow}</Fragment> : (
              <TableRow key={c.id}>
                <TableCell className="text-center">{formatStimNumber(c.percent)}%</TableCell>
                <TableCell className="text-center">{formatStimNumber(c.doseMl)}</TableCell>
                <TableCell className="text-center">{c.ratio}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button size="icon" variant="ghost" onClick={() => startEdit(c)} disabled={editingId !== null}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" onClick={() => remove(c)} disabled={editingId !== null}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {editingId === "new" && editRow}
            {!loading && items.length === 0 && editingId !== "new" && (
              <TableRow><TableCell colSpan={4} className="text-center text-sm text-muted-foreground">Nenhuma concentração cadastrada.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        <div className="flex justify-end">
          <Button variant="outline" onClick={startNew} disabled={editingId !== null}>
            <Plus className="h-4 w-4" /> Nova concentração
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

