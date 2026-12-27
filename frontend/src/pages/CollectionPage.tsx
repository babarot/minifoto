import { Link } from 'react-router'
import { words } from '@/messages'

export function CollectionPage() {
  return (
    <>
      <h1>{words.collections}</h1>
      <Link to="/map">{words.map}</Link>
    </>
  )
}
