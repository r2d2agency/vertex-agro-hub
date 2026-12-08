import { useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  createStimProduct, deleteStimProduct, updateStimProduct, useStimProducts, type StimProduct,
} from "@/lib/stim-products";

/** Cadastro dos produtos de estimulação (Ethephon etc.), com ativar/desativar. */
export function StimProductsDialog({
  companyId, open, onOpenChange, onChanged,
}: {
  companyId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onChanged?: () => void;
}) {
  const { items, loading, reload } = useStimProducts(open ? companyId : null);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  function cancel() { setEditingId(null); setName(""); }

  async function run(fn: () => Promise<unknown>, ok: string) {
    setSaving(true);
    try {
      await fn();
      toast.success(ok);
      await reload();
      onChanged?.();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao salvar");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    const v = name.trim();
    if (!v) { toast.error("Informe o nome do produto"); return; }
    const ok = editingId === "new"
      ? await run(() => createStimProduct(companyId, v), "Produto cadastrado")
      : await run(() => updateStimProduct(editingId!, { name: v }), "Produto atualizado");
    if (ok) cancel();
  }

  function toggle(p: StimProduct, active: boolean) {
    void run(() => updateStimProduct(p.id, { active }), active ? "Produto ativado" : "Produto desativado");
  }

  function remove(p: StimProduct) {
    if (!window.confirm(`Excluir o produto "${p.name}"? Para só esconder dos formulários, use Desativar.`)) return;
    void run(() => deleteStimProduct(p.id), "Produto excluído");
  }

  const nameInput = (
    <div className="flex items-center gap-1">
      <Input
        autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ex.: Ethephon 10%"
        className="h-8" onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") cancel(); }}
      />
      <Button size="icon" variant="ghost" disabled={saving} onClick={save}><Check className="h-4 w-4 text-primary" /></Button>
      <Button size="icon" variant="ghost" onClick={cancel}><X className="h-4 w-4" /></Button>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) cancel(); onOpenChange(o); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Produtos de estimulação</DialogTitle>
          <DialogDescription>
            Só os produtos ativos aparecem ao agendar ou registrar uma estimulação. Desativar não apaga o histórico.
          </DialogDescription>
        </DialogHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Produto</TableHead>
              <TableHead className="w-24 text-center">Ativo</TableHead>
              <TableHead className="w-24 text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && items.length === 0 ? (
              <TableRow><TableCell colSpan={3} className="text-center text-sm text-muted-foreground">Carregando…</TableCell></TableRow>
            ) : items.map((p) => (
              <TableRow key={p.id} className={p.active ? "" : "opacity-60"}>
                <TableCell className="font-medium">
                  {editingId === p.id ? nameInput : p.name}
                </TableCell>
                <TableCell className="text-center">
                  <Switch checked={p.active} disabled={saving || editingId !== null} onCheckedChange={(v) => toggle(p, v)} />
                </TableCell>
                <TableCell className="text-right">
                  {editingId !== p.id && (
                    <div className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" disabled={editingId !== null} onClick={() => { setEditingId(p.id); setName(p.name); }}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button size="icon" variant="ghost" disabled={editingId !== null} onClick={() => remove(p)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {editingId === "new" && (
              <TableRow><TableCell colSpan={3}>{nameInput}</TableCell></TableRow>
            )}
            {!loading && items.length === 0 && editingId !== "new" && (
              <TableRow><TableCell colSpan={3} className="text-center text-sm text-muted-foreground">Nenhum produto cadastrado.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        <div className="flex justify-end">
          <Button variant="outline" onClick={() => { setEditingId("new"); setName(""); }} disabled={editingId !== null}>
            <Plus className="h-4 w-4" /> Novo produto
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
