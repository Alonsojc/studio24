interface EmptyStateProps {
  title: string;
  description: string;
  action?: React.ReactNode;
}

export default function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="text-center py-10">
      <h3 className="text-sm font-bold tracking-[0.05em] text-neutral-800 uppercase">{title}</h3>
      <p className="text-sm text-neutral-500 mt-1.5 max-w-xs mx-auto">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
