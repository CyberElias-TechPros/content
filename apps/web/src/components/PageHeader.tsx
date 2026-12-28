import type { ReactNode } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { motion } from "framer-motion";

export default function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 2.5, gap: 2 }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800, letterSpacing: "-0.02em" }}>{title}</Typography>
          {subtitle && <Typography sx={{ color: "text.secondary", fontSize: 14, mt: 0.5 }}>{subtitle}</Typography>}
        </Box>
        {action}
      </Stack>
    </motion.div>
  );
}
