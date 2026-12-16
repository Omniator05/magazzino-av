import { useTranslation } from 'react-i18next'
import { useConfirm } from '../context/ConfirmProvider'
import { deleteSeriesWithInventoryCheck } from '../utils/kitInventory'
import SaveButton from './SaveButton'

// "Elimina l'intera serie" nel form di modifica di un evento ricorrente. L'icona cestino del form elimina solo
// questo evento; qui vanno via tutte le occorrenze non ancora finite (vedi deleteSeriesWithInventoryCheck).
// Loader mentre lavora, spunta a fine azione (poi `onDone` chiude il form: l'evento che si stava modificando non
// esiste più) oppure bottone rosso con la X se qualcosa è andato storto.
export default function DeleteSeriesButton({ event, onDone }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // true solo se ha davvero eliminato; annullando la conferma il bottone torna com'era
  const run = async () => (await deleteSeriesWithInventoryCheck({ event, confirm, t })) > 0

  return (
    <SaveButton onSave={run} onDone={onDone} errorFeedback className="btn btn-red btn-full" style={{ minHeight: 44 }}>
      {t('events.deleteSeriesButton')}
    </SaveButton>
  )
}
